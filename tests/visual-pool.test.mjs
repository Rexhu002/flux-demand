import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';

const read=file=>readFileSync(new URL('../dist/'+file,import.meta.url),'utf8');
const css=read('workbench.css');
const fieldNames=(html,attr)=>[...html.matchAll(new RegExp(attr+'="([^"]+)"','g'))].map(match=>match[1]);

function pool({desktop=true,full=false,readOnly=false}={}){
  const handlers={};
  const row={id:27,rank:2,title:'订单明细',cat:'流量策略',state:'技术/设计方案产出',priority:'P1',updated:'2026-12-09',prdUrl:'https://example.test/doc'};
  const ctx={
    row,full,matchMedia:query=>({matches:desktop&&query==='(min-width:701px)',addEventListener(){}}),
    document:{addEventListener:(key,fn)=>(handlers[key]??=[]).push(fn)},window:{addEventListener(){}},
    localStorage:{getItem:()=>null,setItem(){},removeItem(){}},
    defaultExperimentScope:'全部',view:{nav:'需求空间',order:'rank'},workspaceState:{access:{publicReadOnly:readOnly}},
    cats:[row.cat],catColors:[[]],states:[row.state],stateColors:[],prs:[row.priority],prColors:[],
    icon:()=>'',tint:()=>'',esc:String,pill:String,displayDate:String,safeHttpUrl:String,
    demandPlacementLabel:()=>'',demandPersonCell:(_,field)=>'<span class="person-value">'+field+'</span>',
    hasLinkedExperiment:()=>true,poolExperimentResult:()=>'+15%'
  };
  const evaluate=code=>runInNewContext(code,ctx);
  evaluate(read('pool-widths.js')+'\n'+read('pool.js')+'\nmobileFullTable=full;');
  return {render:()=>evaluate('poolTable([row])'),handlers};
}

test('the summary uses one set of interactive cells across both rail widths',()=>{
  const html=pool().render();
  const fields=fieldNames(html,'data-pool-field');
  assert.equal(fields.length,8);
  assert.deepEqual(fieldNames(html,'data-pool-heading'),fields);
  assert.deepEqual(fieldNames(html,'data-resize-column'),fields);
  for(const control of ['data-sort="rank"','data-quick-select="state"','data-edit-demand="27"',
    'data-experiment-link="27"','data-switch-sid="27"','href="https://example.test/doc"']){
    assert.equal(html.split(control).length,2,control);
  }
  const layouts=[...css.matchAll(/#results \.pool-compact tbody tr\{\s*grid-template-areas:([^;}]*)/g)];
  assert.equal(layouts.length,2);
  for(const [,layout] of layouts){
    const rows=[...layout.matchAll(/"([^"]+)"/g)].map(match=>match[1].split(' '));
    assert.deepEqual(new Set(rows.flat()),new Set(fields));
    assert.ok(rows.every(row=>row.length===rows[0].length));
    assert.deepEqual(rows[0].filter(f=>f!=='experiment'),['title','state','rank','actions']);
    assert.deepEqual(rows[1].filter(f=>!['title','experiment'].includes(f)),['owner','engineers','prdUrl']);
  }
});

test('full and mobile tables keep all columns, and read-only titles have no rename button',()=>{
  for(const options of [{desktop:false},{full:true}]){
    const html=pool(options).render();
    assert.equal(fieldNames(html,'data-pool-field').length,11);
    assert.match(html,/data-pool-field="placements"/);
    assert.match(html,/data-sort="updated"/);
    assert.match(html,/data-quick-select="priority"/);
    assert.match(html,/data-field="title"/);
  }
  assert.doesNotMatch(pool({readOnly:true}).render(),/class="rename-demand"/);
});

test('keyboard resizing persists and resets a summary width without changing the row actions',()=>{
  const {handlers,render}=pool();
  const table={style:{setProperty(){},removeProperty(){}}};
  const handle={dataset:{resizeColumn:'title'},getAttribute:()=>166,setAttribute(){},
    parentElement:{getBoundingClientRect:()=>({width:195})},closest:s=>s==='table'?table:null};
  const key=key=>handlers.keydown[0]({key,target:{closest:()=>handle},preventDefault(){}});
  key('ArrowRight');
  assert.match(render(),/--width-title:203px/);
  key('Home');
  assert.doesNotMatch(render(),/--width-title:/);
  assert.match(render(),/data-edit-demand="27"/);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

function app(){
  const registry=new Map();
  const c=vm.createContext({document:{addEventListener(){}},window:{addEventListener(){}},HTMLElement:class{},
    customElements:{define:(key,type)=>registry.set(key,type)},companyProfile:{primary_metric:'cost'},
    esc:s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;')});
  for(const file of ['experiment-core','group-report','did','experiments','segment-overview','experiment-report']){
    vm.runInContext(readFileSync(new URL('../dist/'+file+'.js',import.meta.url),'utf8'),c,{filename:file});
  }
  return {c,registry};
}
const values=spend=>({spend,impressions:100,clicks:10,deep:2});
const pair=(treatment,amount)=>({control:'a',treatment,split:true,first:'2026-12-09',last:'2026-12-11',n:3,a:values(100),b:values(amount)});
const key=id=>JSON.stringify([true,'a',id]);
function fixture(){
  return {aggregation:'workspace',arms:[{name:'基线',id:'a'},{name:'策略 B',id:'b'},{name:'策略 C',id:'c'}],
    overview:{places:2,pairs:[pair('b',105.8),pair('c',53.6)],didPairs:[]}};
}
// The options name every strategy, even when only one has been selected.
// Assertions target the actual reading, not the text inside a collapsed picker.
function focus(html){return html.split('<table>')[0].replace(/<select\b[^>]*>[\s\S]*?<\/select>/g,'').replace(/<[^>]*>/g,' ');}
test('ordinary observation precedes the original matrix and follows the selected metric, scope and pair',()=>{
  const {c}=app(),run=fixture(),copy=structuredClone(run);
  const html=c.overviewPanel(run,2,'ordinary',['推荐卡'],['cpa','cost']);
  assert.match(focus(html),/第 2 段 · 推荐卡 · 普通实验 · 工作区数据.*3 个完整日.*策略 B · 消耗相对变化.*\+5.80%.*策略 B 高于基线，策略 C 低于基线/);
  assert.equal(html.match(/class="experiment-focus"/g).length,1);
  assert.match(html,/<tbody><tr><th scope="row">CPA/);
  assert.equal(html.match(/<th scope="row">/g).length,7);
  assert.deepEqual(run,copy);
  const clicked=focus(c.overviewPanel(run,2,'ordinary',null,null,key('c')));
  assert.match(clicked,/策略 C · 消耗相对变化.*-46.40%/);
  assert.doesNotMatch(clicked,/建议|放量|上线|正向|负向/);
  run.overview.pairs[1].last='2026-12-10';
  const separate=focus(c.overviewPanel(run,2,'ordinary',null,null,key('c')));
  assert.match(separate,/各组纳入日期不同.*策略 C 低于基线。.*另有 1 组/);
  assert.doesNotMatch(separate,/策略 B 高于/);
});
test('DID uses net effects in points, retains true zero and follows the active comparison',()=>{
  const {c}=app(),run=fixture();
  run.analysisMetric='ctr';
  run.overview.didPairs=run.overview.pairs.map((p,i)=>({...p,pre:1,post:1,values:{ctr:{reference:0,effect:i?-0.25:0}}}));
  const html=c.overviewPanel(run,2,'did');
  assert.match(html,/生效后日均/);
  assert.doesNotMatch(html,/overview-daily/);
  assert.match(focus(html),/DID 分析.*策略 B · CTR净变化.*0.00 个百分点.*策略 B 与推算值持平/);
  const slot={dataset:{readings:html.match(/data-readings="([^"]*)"/)[1].replaceAll('&quot;','"')}};
  const panel={dataset:{focusPair:key('c')},querySelectorAll:()=>[],querySelector:()=>slot};
  c.markReportPair(panel);
  assert.match(slot.innerHTML,/策略 C · CTR净变化.*-0.25 个百分点/);
  panel.dataset.focusPair='unmatched';c.markReportPair(panel);
  assert.match(slot.innerHTML,/暂无可比数据/);
  assert.doesNotMatch(slot.innerHTML,/策略 B|策略 C/);
});
test('unavailable comparisons and zero denominators do not produce invented changes',()=>{
  const {c}=app(),run=fixture();
  run.overview.pairs[0].a.spend=0;
  assert.match(focus(c.overviewPanel(run,1,'ordinary',null,null,key('b'))),/对照值为 0/);
  c.companyProfile.primary_metric='cpa';
  run.overview.pairs[0].a.deep=0;
  const unavailable=focus(c.overviewPanel(run,1,'ordinary',null,null,key('b')));
  assert.match(c.overviewPanel(run,1,'ordinary',null,null,key('b')),/data-report-focus[\s\S]*selected>策略 B 对比 基线/);
  assert.match(unavailable,/策略 B · CPA.*暂无可比数据/);
  assert.doesNotMatch(unavailable,/%|Infinity|NaN|策略 C/);
  assert.match(c.overviewPanel(run,1,'did'),/等待基线期/);
  run.overview.pairs=[];
  assert.doesNotMatch(c.overviewPanel(run,1,'ordinary'),/experiment-focus|高于|低于/);
});
test('the external overview uses the selected segment metric without extra reads',async()=>{
  const {c,registry}=app(),run=fixture(),requests=[];
  run.aggregation='source_group_mean';
  run.overview.pairs[0].b.deep=4;
  c.externalRequest=async(company,params)=>{requests.push(params);return run;};
  let read;
  c.watchExperimentReads=(_node,config)=>{read=config.read;};
  const Host=registry.get('segment-overview'),el=Object.assign(new Host(),{isConnected:true,closest:()=>null,
    dataset:{company:'demo',experimentRow:'5',segment:'2',method:'ordinary',analysisMetric:'cpa',places:'["搜索"]'}});
  el.connectedCallback();await read();
  assert.equal(requests.length,1);assert.equal(requests[0].view,'overview');
  assert.match(focus(el.innerHTML),/搜索.*外部取数 · 组均值.*CPA相对变化.*-47.10%/);
  assert.match(el.innerHTML,/日均 33.33 元/);
  assert.equal(run.analysisMetric,undefined);
});
test('review conclusions are scoped to the selected segment, escaped and expandable when long',()=>{
  const {c}=app(),current={number:2,conclusion:'新段结论'};
  assert.equal(c.segmentConclusion({number:1,closed:'2026-12-08'}),'');
  assert.match(c.segmentConclusion(current),/第 2 段回收结论.*新段结论/);
  const old=c.segmentConclusion({number:1,closed:'2026-12-08',conclusion:'旧段记录 <img>'.repeat(16)+'末尾'});
  assert.match(old,/第 1 段回收结论.*<summary>.*查看全文.*&lt;img>.*末尾/);
  assert.doesNotMatch(old,/新段结论|<img>/);
});

test('overview daily means use each pair’s complete days, even when dates have gaps, and leave rates unchanged',()=>{
  const {c}=app(),run=fixture();
  const [b,d]=run.overview.pairs;
  b.n=2; // Dec 9 and 11 only, two placements each. Totals already include both placements.
  b.b.spend=0;
  d.b.spend=100;
  const amounts=html=>[...html.matchAll(/<small class="overview-daily">日均 ([^<]+)<\/small>/g)].map(m=>m[1]);
  for(const source of ['workspace','source_group_sum','source_group_mean']){
    run.aggregation=source;
    const rows=c.overviewPanel(run,2,'ordinary').split('<tbody>')[1].split('</tbody>')[0].split('</tr>');
    assert.deepEqual(amounts(rows[0]),['50 元','0 元','33.33 元','33.33 元']);
    assert.deepEqual(amounts(rows[1]),['50','50','33.33','33.33']);
    assert.deepEqual(amounts(rows[2]),['5','5','3.33','3.33']);
    assert.deepEqual(amounts(rows[4]),['1','1','0.67','0.67']);
    for(const i of [3,5,6])assert.deepEqual(amounts(rows[i]),[]);
    assert.match(rows[3],/10.00%/);
    assert.match(rows[6],/50 元/);
  }
  run.overview.pairs=[{...b,a:{spend:40},b:{spend:24}}];
  assert.deepEqual(amounts(c.overviewPanel(run,2,'ordinary')),['20 元','12 元']);
  run.overview.pairs[0].n=0;
  assert.deepEqual(amounts(c.overviewPanel(run,2,'ordinary')),[]);
});

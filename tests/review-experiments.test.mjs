import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

function session(){
  const ctx=vm.createContext({document:{addEventListener(){}},window:{addEventListener(){},location:{}},history:{state:null},URLSearchParams,
    HTMLElement:class{},customElements:{define(key,ctor){if(key==='external-experiment')ctx.Report=ctor;}},companyId:'acme',experimentKeys:['experimentId'],demoMode:false,reportToday:()=> '2026-12-12',esc:String});
  for(const name of ['experiment-core','revenue','did','segment-model','segments','group-report','experiments','manual-tracking','inspect','experiment-report','report-reference']){
    vm.runInContext(readFileSync(new URL('../dist/'+name+'.js',import.meta.url),'utf8'),ctx,{filename:name});
  }
  return ctx;
}
const pair=(treatment)=>JSON.stringify([true,'A',treatment]);
const stage={number:1,start:'2026-12-01',experimentId:'exp',unit:'元',primaryMetric:'消耗',placements:['feed','search'],
  experimentArms:['A','B','C'].map((sid,i)=>({role:i?'treatment':'control',sid,name:sid})),
  metricGroups:['feed','search'].flatMap(placement=>['B','C'].map(sid=>({controlSid:'A',sid,placement,name:sid,days:[]}))),
  didWindows:[{experimentId:'exp',metric:'消耗',unit:'元',start:'2026-12-02',intervention:'2026-12-04',end:'2026-12-10',observationSource:JSON.stringify([0,'A','B']),placements:['feed','search']}]};
function open(ctx,details){
  const ref={at:'2026-12-11T08:00:00Z',segment:1,id:'quoted',method:'did',places:stage.placements,...details};
  const row={...stage,id:42,state:'实验中',reportReferences:[{...ref,at:'2026-12-12T08:00:00Z',observation:stage.didWindows[0].observationSource,checks:[],previous:[ref]}]};
  ctx.allSegments=()=>[stage];ctx.trackedExperiments=()=>[row];
  ctx.window.location.hash=ctx.referenceLink(row,ref);
  ctx.restoreExperimentRoute();
  return row;
}

test('reopening an earlier workspace DID citation restores its exact observation across duplicate SID pairs',()=>{
  const ctx=session(),observation=JSON.stringify([3,'A','C']);
  const row=open(ctx,{source:'workspace',observation,checks:[]});
  const choice=ctx.reportChoiceFor('acme',42,1,'workspace');
  assert.equal(choice.observation,observation);
  assert.doesNotMatch(ctx.window.location.hash,/observation|%22C%22/);
  const html=ctx.didPanel(row,false,'',choice.observation);
  assert.match(html,/<option value="3" selected>C 相对 A · search<\/option>/);
  assert.equal(row.didWindows[0].observationSource,JSON.stringify([0,'A','B']));
  const removed=ctx.didPanel({...row,metricGroups:row.metricGroups.slice(0,3)},false,'',choice.observation);
  assert.match(removed,/请确认版位和分组/);
});
test('each external placement reopens with the DID comparison from the linked version only',()=>{
  const ctx=session();
  open(ctx,{source:'external',checks:[{place:'search',pair:pair('C')},{place:'feed',pair:pair('B')}]});
  const choice=(place,company='acme',segment=1,source='external')=>ctx.reportChoiceFor(company,42,segment,source,place);
  assert.equal(choice('feed').pair,pair('B'));
  assert.equal(choice('search').pair,pair('C'));
  assert.ok(!choice('other').pair);
  assert.ok(!choice('search','other').pair);
  assert.ok(!choice('search','acme',2).pair);
  assert.ok(!choice('search','acme',1,'workspace').pair);
});
function mount(ctx,placement,did){
  const el=new ctx.Report();
  el.dataset={company:'acme',experimentRow:'42',segment:'1',placement,preview:'{}',did:did?'{}':''};
  el.closest=()=>({previousElementSibling:{}});
  el.syncSource=el.draw=()=>{};
  el.connectedCallback();
  return el;
}
test('external report controls use the linked comparison in each placement',()=>{
  const ctx=session();
  open(ctx,{source:'external',checks:[{place:'search',pair:pair('C')},{place:'feed',pair:pair('B')}]});
  assert.equal(mount(ctx,'search',true).didPair,pair('C'));
  assert.equal(mount(ctx,'feed',true).didPair,pair('B'));
  open(ctx,{source:'external',method:'ordinary',checks:[{place:'search',reference:'A2'},{place:'feed',reference:'A1'}]});
  assert.equal(mount(ctx,'feed',false).reference,'A1');
  assert.equal(mount(ctx,'search',false).reference,'A2');
});

test('a combined workspace DID reference keeps its arm or all arms without guessing a placement',()=>{
  const ctx=session(),workspace={dataset:{},querySelector:()=>null};
  const section={querySelector:()=>null,closest:()=>workspace};
  ctx.focusStrategyMatrix=ctx.markReportPair=()=>{};
  ctx.esc=s=>String(s).replaceAll('"','&quot;');
  for(const original of [pair('C'),'']){
    const row=open(ctx,{source:'workspace',basis:'overview',observation:original,checks:[]});
    const restored=ctx.reportChoiceFor('acme',42,1,'workspace');
    const html=ctx.didPanel(row,false,restored.pair,restored.observation,restored.allPairs);
    assert.match(html,original?/C 对比 A · 选择版位查看明细/:/全部分组 · 选择版位查看明细/);
    assert.equal(html.match(/data-did-result="\d+"[^>]* hidden>/g)?.length,4);
    ctx.syncDidFocus(section,html.match(/data-overview-pair="([^"]*)"/)?.[1].replaceAll('&quot;','"'));
    assert.equal(workspace.dataset.focusPair,original);
  }
  ctx.syncDidFocus(section);
  assert.equal(workspace.dataset.focusPair,'unmatched');
});

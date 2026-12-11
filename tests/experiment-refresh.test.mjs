import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

function frontend(){
  const registry=new Map(),doc=new EventTarget(),events=[];
  doc.addEventListener('experiment-data-refresh',e=>events.push(e.detail));
  const ctx=vm.createContext({document:doc,CustomEvent,URLSearchParams,structuredClone,setTimeout,clearTimeout,
    HTMLElement:class{},customElements:{define:(name,type)=>registry.set(name,type)}});
  for(const name of ['experiment-refresh','external-experiment','experiment-report']){
    vm.runInContext(readFileSync(new URL('../dist/'+name+'.js',import.meta.url),'utf8'),ctx);
  }
  return {ctx,registry,doc,events};
}
test('DID and older pages signal successful manual commands and changed polls without echoing reads',async()=>{
  const {ctx,registry,events}=frontend(),Report=registry.get('external-experiment');
  for(const did of [false,true]){
    const el=Object.assign(new Report(),{company:'east',placement:'feed',dataset:{experimentRow:'42',segment:'2'},
      isConnected:true,pages:did?[]:['2026-12-01'],did:did?{}:null,watcher:{visible:()=>true},syncSource(){},draw(){},poll(){}});
    const data={enabled:true,placement:'feed',days:[],configVersion:'v1',lastSuccess:42,dataThrough:'2026-11-30',state:'ready'};
    el.data=structuredClone(data);
    const calls=[];let reject=false;
    ctx.externalRequest=async(company,params,body)=>{
      calls.push({company,params,body});if(body&&reject)throw Error('冷却中');return structuredClone(data);
    };
    events.length=0;
    await el.refresh(true);
    assert.equal(events.length,1);assert.equal(events[0].reason,'manual');
    assert.deepEqual({...events[0]},{company:'east',demandId:'42',segment:2,placement:'feed',configVersion:'v1',reason:'manual'});
    assert.equal(did?calls[1].params.view:calls[1].params.before,did?'did':'2026-12-01');
    data.days.push({date:'2026-11-28',status:'pending'});
    await el.refresh(false,'poll');await el.refresh(false,'poll');
    assert.deepEqual(events.map(e=>e.reason),['manual','auto']);
    data.lastSuccess++;await el.refresh(false,'event');
    reject=true;await el.refresh(true);
    assert.equal(events.length,2);
    assert.equal(calls.filter(c=>c.body).length,2);
  }
});
test('a signal during an in-flight GET permits only one follow-up and isolates mutable DID pages',async()=>{
  const {ctx}=frontend(),calls=[];
  ctx.fetch=async()=>{
    const pending=Promise.withResolvers();calls.push(pending);
    return {ok:true,json:()=>pending.promise};
  };
  const params={view:'did',id:'42',segment:1},read=()=>ctx.externalRequest('east',params);
  const first=read();
  ctx.emitExperimentRefresh({company:'east',demandId:'42',reason:'config'});
  const next=read(),peer=read();
  assert.equal(calls.length,1);
  calls[0].resolve({days:[1]});await first;await new Promise(setImmediate);
  assert.equal(calls.length,2);
  calls[1].resolve({days:[2]});const [a,b]=await Promise.all([next,peer]);
  a.days.push(3);assert.deepEqual(b.days,[2]);
});
test('changes to experimental inputs invalidate after a save while unrelated edits do not',()=>{
  const {ctx}=frontend(),row={title:'实验',experimentArms:[{sid:'1'}],placements:['feed']};
  assert.equal(ctx.experimentInputsChanged(row,{...row,title:'新标题'}),false);
  for(const edit of [{experimentArms:[{sid:'2'}]},{placements:['search']},{didWindows:[{}]},{segmentHistory:[{}]},{expEnd:'2026-12-10'}]){
    assert.equal(ctx.experimentInputsChanged(row,{...row,...edit}),true);
  }
});

test('visible comparison and freshness reread the current result, keep the quoted snapshot and ignore other scopes',async()=>{
  const {ctx,registry,doc}=frontend();
  const check={place:'feed',version:'v1',value:'v2/2026-12-01/old'};
  const ref={id:'quote',at:'2026-12-02',source:'external',segment:2,method:'ordinary',places:['feed'],checks:[check],lines:['旧结果']};
  Object.assign(ctx,{companyId:'east',rows:[{id:42,reportReferences:[ref]}],allSegments:()=>[{number:2}],
    activityDayFormat:{format:()=>''},reportPlacementScope:()=>({options:['feed']}),esc:String,demoMode:false});
  ctx.customElements.get=()=>({citationLines:({data})=>[data.days[0].date]});
  vm.runInContext(readFileSync(new URL('../dist/report-reference.js',import.meta.url),'utf8'),ctx);
  let count=0,date='2026-12-01';
  ctx.fetch=async()=>{count++;return {ok:true,json:async()=>({enabled:true,configVersion:'v1',placement:'feed',days:[{date,status:'ready'}]})};};
  const output={isConnected:true};
  const compare=Object.assign(new (registry.get('reference-comparison'))(),{dataset:{row:'42',segment:'2',ref:'quote',at:ref.at},
    isConnected:true,parentElement:{},querySelector:()=>output});
  const freshness=Object.assign(new (registry.get('reference-freshness'))(),{dataset:{id:'42',ref:'quote',at:ref.at},isConnected:true});
  const settle=()=>new Promise(resolve=>setTimeout(resolve,100));
  compare.connectedCallback();freshness.connectedCallback();await settle();
  assert.match(output.innerHTML,/2026-12-01/);const baseline=count;
  const emit=(company,demandId,segment)=>ctx.emitExperimentRefresh({company,demandId,segment,reason:'auto'});
  date='2026-12-03';emit('west','42',2);emit('east','43',2);emit('east','42',1);await settle();assert.equal(count,baseline);
  emit('east','42',2);emit('east','42',2);await settle();
  assert.match(output.innerHTML,/2026-12-03/);assert.match(freshness.textContent,/已有 2026-12-03/);
  assert.deepEqual(ref.lines,['旧结果']);assert.ok(count-baseline<=2);
  doc.hidden=true;const last=count;emit('east','42',2);await settle();assert.equal(count,last);
  compare.disconnectedCallback();freshness.disconnectedCallback();
  doc.hidden=false;doc.dispatchEvent(new Event('visibilitychange'));await settle();assert.equal(count,last);
});

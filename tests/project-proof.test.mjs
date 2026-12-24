import test from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '../server/sqlite.mjs';
import {workbenchApi} from '../server/member-access.mjs';
import '../dist/memory-evidence.js';
const ref={id:'saved-1',at:'2026-12-17T12:00:00Z',date:'2026-12-17',segment:1,source:'external',method:'did',analysisMetric:'cost',
  period:{start:'2026-12-01',through:'2026-12-16',range:'filter',excluded:['2026-12-12'],reason:'数据延迟'},
  places:['版位 A','版位 B'],lines:['保留当时的分段和结果','观测样本不能替代真实因果'],week:false,meeting:true,
  owner:'',action:'',review:'',result:''};
const second={...ref,id:'second',segment:2,method:'ordinary',source:'workspace'};
const tracker={...ref,id:'tracker',lines:[]};
const active={id:1,owner:'',title:'覆盖延迟回查',state:'实验中',priority:'P1 高',cat:'广告体验',
  created:'2026-12-03',updated:'2026-12-05',logs:[],sidStart:'2026-12-03',reportReferences:[ref,second,tracker]};
async function setup(t,row=active){
  const db=openDatabase(':memory:');t.after(()=>db.close());
  const url='/api/project-memory?id=1';
  const request=async (path,body,status=200)=>{
    const headers={'content-type':'application/json'};
    const req=new Request('https://local.example'+path,{method:body?'POST':'GET',headers,body:body&&JSON.stringify(body)});
    const res=await workbenchApi(req,db,{},'',{subject:'test',issuer:'system',owner:true});
    const data=await res.json();assert.equal(res.status,status,JSON.stringify(data).slice(0,240));return data;
  };
  const put=(revision,v)=>request('/api/workspace',{revision,changes:[{c:'demands',k:'1',v}]});
  await put(0,row);
  const {version}=await request(url);
  const save=(data,status=200)=>request(url,{eventId:crypto.randomUUID(),demandVersion:version,...data},status);
  const note=(await save({op:'add',kind:'hypothesis',text:'怀疑素材覆盖存在差异。'})).item;
  const verify={op:'verify',state:'refuted',id:note.id,baseVersion:1,reference:FlowProof.choice(ref)};
  return {note,verify,request,url,save,put};
}

test('only current, explicitly chosen citations with matching stage and actual data may support a review',async t=>{
  const {save,note,request,verify,url}=await setup(t);
  const before=await request('/api/workspace');
  assert.deepEqual(FlowProof.available(active.reportReferences,note),[ref]);
  for(const r of [second,tracker,{...ref,at:'2026-12-12T00:00:00Z'},{...ref,id:'missing'}])
    await save({...verify,reference:FlowProof.choice(r)},409);
  for(const r of [null,[],{id:'',at:ref.at},{id:'saved-1',at:'not a date'},ref,{...verify.reference,segment:1}])
    await save({...verify,reference:r},400);
  await save({...verify,state:'resolved'},400);
  await save({...verify,op:'add',kind:'hypothesis',text:'不能直接附在新记录'},400);
  await save({...verify,op:'correct',kind:'hypothesis',text:'更正时也不可伪造'},400);
  const event={...verify,eventId:'attach1'};
  const {item}=await save(event);
  assert.equal((await save(event)).replayed,true);
  assert.equal(item.result,'');
  assert.equal(item.verificationRef.excluded,1);assert.ok(item.verificationRef.exploratory);
  assert.equal(item.verificationRef.at,ref.at);
  assert.doesNotMatch(JSON.stringify(item.verificationRef),/保留当时|观测样本|版位 A/);
  assert.deepEqual(FlowProof.find(active.reportReferences,item.verificationRef),{snapshot:ref,previous:false});
  assert.equal((await request(url)).items[0].verificationRef.mark,item.verificationRef.mark);
  assert.deepEqual((await request('/api/workspace')).records,before.records);
  const evidence=FlowEvidence.gather({row:active,notes:[item]});
  const answer=FlowEvidence.answer('哪些假设未获支持？',{row:active,records:evidence,stages:[]});
  assert.match(answer.lines[0].text,/复核引用 · 第 1 段.*DID.*排除 1 天.*探索性筛选/);
  assert.equal(FlowEvidence.answer('哪些假设有证据支持？',{row:active,records:evidence,stages:[]}).lines.length,0);
  assert.equal(FlowEvidence.answer('第 2 段的复核结果？',{row:active,records:evidence,stages:[]}).lines.length,0);
});

test('past citation always resolves its actual revision; no fallback to live or in-place changed data',async t=>{
  const {put,request,save,url,verify}=await setup(t);
  const {item}=await save(verify);
  const next={...ref,at:'2026-12-18T12:00:00Z',lines:['更新以后的结果'],previous:[ref]};
  await put(1,{...active,reportReferences:[next]});
  const found=(await request(url)).items[0];
  assert.deepEqual(found.verificationRef,item.verificationRef);
  assert.deepEqual(FlowProof.find([next],found.verificationRef),{snapshot:ref,previous:true});
  for(const list of [[],[ref,ref],[{...next,previous:[]}],[{...ref,lines:['改动原文']}],
    [{...ref,period:{...ref.period,excluded:['2026-12-13']}}],[{...ref,method:'ordinary'}]]){
    assert.match(FlowProof.find(list,found.verificationRef).notice,/不可用/);
  }
  const {version}=await request(url);
  const reopened=(await save({id:found.id,op:'reopen',baseVersion:2,demandVersion:version})).item;
  assert.equal(reopened.verificationRef,undefined);
  await save({...verify,demandVersion:version,baseVersion:3},409);
  const without=(await save({...verify,baseVersion:3,demandVersion:version,reference:undefined,state:'supported'})).item;
  assert.equal(without.verificationRef,undefined);
  const trail=(await request(url+'&history='+item.id)).items;
  assert.equal(trail.find(v=>v.version===2).verificationRef.at,ref.at);
});
test('private projects cannot attach a shared reference, even with a fabricated association',async t=>{
  const {save,note,verify}=await setup(t,{...active,visibility:'private',reportReferences:[]});
  assert.deepEqual(FlowProof.available([ref],note),[]);
  await save(verify,409);
  await save({...verify,reference:undefined});
});
test('unsegmented notes can cite a specific segment without changing their own timeline',async t=>{
  const {note,verify,save,request,url}=await setup(t,{...active,sidStart:'',state:'待排期'});
  assert.equal(note.segment,null);
  assert.deepEqual(FlowProof.available([second],note),[second]);
  const {item}=await save({...verify,reference:FlowProof.choice(second)});
  assert.equal(item.segment,null);assert.equal(item.verificationRef.segment,2);
  const lookup=url+'&kind=hypothesis&state=reviewed&segment=';
  assert.deepEqual((await request(lookup+2)).items.map(n=>n.id),[note.id]);
  assert.equal((await request(lookup+1)).items.length,0);
  await save({op:'reopen',id:note.id,baseVersion:2});
  assert.equal((await request(lookup+2)).items.length,0);
  assert.equal((await request(url+'&kind=hypothesis&segment=2')).items.length,0);
});

test('a single-placement DID reference resolves its own baseline instead of the present-day window',()=>{
  const window={start:'2026-12-02',baselineEnd:'2026-12-05',intervention:'2026-12-08',end:'2026-12-15'};
  const current={...ref,period:null,checks:[{place:'A',version:'v1',did:{window}}]};
  const n={kind:'hypothesis',segment:1,state:'open'};
  const proof=FlowProof.attach([current],n,FlowProof.choice(current));
  assert.deepEqual(proof.window,window);
  assert.match(FlowProof.label(proof),/窗口 2026-12-02 至 2026-12-15.*生效日 2026-12-08/);
  assert.equal(FlowProof.didWindow({...current,checks:[...current.checks,{did:{window:{...window,start:'2026-12-03'}}}]}),undefined);
  const later={...current,checks:[{...current.checks[0],version:'v2'}]};
  assert.match(FlowProof.find([later],proof).notice,/不可用/);
  assert.deepEqual(FlowProof.didWindow({...ref,windowSpec:window}),window);
  assert.equal(FlowProof.didWindow({...ref,method:'ordinary',windowSpec:window}),undefined);
});

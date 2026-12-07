import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openDatabase} from '../server/sqlite.mjs';
import {workspaceApi} from '../server/api.mjs';

test('meeting feedback can be captured before a demand exists, followed up and read after restart',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'flow-feedback-')),file=join(dir,'db.sqlite');
  let db=openDatabase(file);
  const template=readFileSync(new URL('../dist/workspace.md',import.meta.url),'utf8');
  const api=(path,body)=>workspaceApi(new Request('https://work.test'+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{}),db,template);
  const at=new Date().toISOString(),row={id:crypto.randomUUID(),text:'拆分广告位核对消耗差异',meeting:'策略周会',meetingDate:'2026-12-01',demandId:null,owner:'',dueDate:'',status:'待跟进',createdAt:at,updatedAt:at,updates:[]};
  const write=(rev,v)=>api('/api/workspace',{revision:rev,changes:[{c:'feedback',k:v.id,v}]});
  try{
    assert.equal((await write(0,row)).status,200);
    assert.equal((await write(1,{...row,dueDate:'2026-02-31'})).status,400);
    const next={...row,owner:'Rex',dueDate:'2026-12-03',status:'已处理',updates:[{at,status:'已处理',note:'已与数据同学核对埋点'}]};
    assert.equal((await write(1,next)).status,200);
    assert.equal((await write(1,row)).status,409);
    db.close();db=openDatabase(file);
    assert.deepEqual((await (await api('/api/workspace')).json()).records.feedback,[next]);
    const other=crypto.randomUUID();
    assert.equal((await api('/api/companies',{id:other,version:0,markdown:template})).status,200);
    assert.deepEqual((await (await api('/api/workspace?company='+other)).json()).records.feedback,[]);
  }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});

test('the meeting form links a demand, records follow-up history and keeps text on save failure',async()=>{
  const {runInNewContext}=await import('node:vm');
  const events={},saveButton={},error={},panel={};
  const form={id:'feedback-form',dataset:{feedbackKey:'feedback-test',version:'',back:''},
    querySelector:s=>s==='[type="submit"]'?saveButton:error};
  let items=[],failure=false;
  const fields={text:'需要拆分卡位',meeting:'周会',meetingDate:'2026-12-01',demandId:'17',owner:'',dueDate:''};
  const context={document:{addEventListener:(k,cb)=>events[k]=cb,querySelector:()=>form},
    demoMode:false,workspaceState:{access:{assignmentPeople:[{id:"Rex",label:"Rex"}]}},databaseRecords:()=>items,rows:[{id:17,title:'卡位实验'}],
    writeCollections:async data=>{if(failure)throw Error('保存失败');items=data.feedback;},
    FormData:class{get(k){return fields[k];}},dialog:{close(){},querySelector:()=>({focus(){}})},
    openDialog:html=>{panel.form=html;},activityTime:String,dhead:()=>'',activityUuid:()=>form.dataset.feedbackKey,
    reportToday:()=>'2026-12-01',esc:v=>String(v??''),$:()=>panel,render(){},toast(){},details(){}};
  runInNewContext(readFileSync(new URL('../dist/workflow.js',import.meta.url),'utf8'),context);
  context.window={addEventListener(){}};context.icon=()=>'';
  runInNewContext(readFileSync(new URL('../dist/pool-filters.js',import.meta.url),'utf8'),context);
  runInNewContext(readFileSync(new URL('../dist/feedback.js',import.meta.url),'utf8'),context);
  context.feedbackForm(null,17,17);
  assert.match(panel.form,/value="17" selected/);
  const submit=()=>events.submit({target:form,preventDefault(){}});
  failure=true;await submit();
  assert.equal(error.textContent,'保存失败');assert.equal(saveButton.disabled,false);assert.equal(items.length,0);
  failure=false;await submit();
  assert.equal(items[0].demandId,17);assert.equal(items[0].status,'待跟进');
  form.dataset.version=items[0].updatedAt;saveButton.disabled=false;
  Object.assign(fields,{status:'已处理',owner:'Rex',note:'已调整'});
  await submit();context.renderFeedback();
  assert.equal(items[0].updates.length,1);
  assert.match(items[0].updates[0].note,/已调整[\s\S]*待跟进 → 已处理/);
  assert.match(panel.innerHTML,/AD-17 · 卡位实验/);
  assert.match(context.feedbackLinked({id:17}),/会议反馈 · 1/);
  assert.doesNotMatch(context.feedbackLinked({id:18}),/需要拆分卡位/);
});

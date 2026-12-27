import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createContext,runInContext} from 'node:vm';
import {feedbackFixture} from './feedback-fixture.mjs';

function load(files,globals={}){
  const events={};
  const ctx=createContext({document:{addEventListener:(type,fn)=>events[type]=fn},window:{addEventListener(){}},events,
    companyId:'one',workspaceState:{access:{}},reportToday:()=> '2026-12-12',esc:v=>String(v??'').replaceAll('"','&quot;'),...globals});
  for(const file of files)runInContext(readFileSync(new URL('../dist/'+file+'.js',import.meta.url),'utf8'),ctx,{filename:file});
  return ctx;
}
const key=(c,t)=>JSON.stringify([true,c,t]);
function overview(items,arms){
  const focus={dataset:{readings:JSON.stringify({label:'消耗',unit:'%',items:items.map(([pair,name,value])=>({
    pair,name,value,control:'对照',scope:JSON.parse(pair)[1]}))})}};
  return {focus,dataset:{},querySelectorAll:()=>[],querySelector:s=>s==='.experiment-focus'?focus:
    s==='segment-overview'&&arms?{result:{arms}}:null};
}
test('ordinary source changes match both SID sets in either direction and never guess from a duplicate, name or index',()=>{
  const ctx=load(['experiment-core','experiments','experiment-report','segment-overview']);
  const arms=[{id:'a',role:'control',sids:['C']},{id:'b',role:'treatment',sids:['B']},{id:'d',role:'treatment',sids:['D2','D1']}];
  const selected=key('a','d'),local=key('C','D1、D2');
  const stack=overview([[selected,'相似品牌',-47],[key('a','b'),'相似商品',4]],arms);
  const workspace=overview([[key('C','B'),'相似商品',4],[local,'品牌',-47]]);
  stack.nextElementSibling=workspace;stack.dataset.focusPair=selected;
  assert.equal(ctx.transferOrdinaryChoice(stack,'workspace'),local);
  assert.match(workspace.focus.innerHTML,/品牌[\s\S]*-47/);
  assert.equal(ctx.transferOrdinaryChoice(stack,'external'),selected);
  ctx.URLSearchParams=URLSearchParams;
  ctx.window.location={hash:'#experiments/12/1?source=external&method=ordinary'};
  ctx.history={replaceState(state,title,url){this.state=state;this.url=url;}};
  ctx.rememberReportChoice({scope:'["one","12","1"]',company:'one',dataset:{experimentRow:'12',segment:'1'}},'workspace',local);
  assert.equal(ctx.history.url,'#experiments/12/1?source=workspace&method=ordinary');
  assert.equal(ctx.history.state.reportPair,local);
  assert.equal(ctx.reportChoiceFor('one',12,1,'workspace').pair,local);
  assert.equal(ctx.reportChoiceFor('one',12,1,'external').pair,undefined);
  for(const invalid of [[key('Z','D1、D2')],[local,key('C','D2,D1')]]){
    const bad=overview(invalid.map(pair=>[pair,'相似品牌',4]));
    stack.nextElementSibling=bad;
    assert.equal(ctx.transferOrdinaryChoice(stack,'workspace'),'unmatched');
    assert.match(bad.focus.innerHTML,/data-overview-reselect/);
    assert.doesNotMatch(bad.focus.innerHTML,/\+4/);
  }
});
test('directory opens the displayed DID comparison and a workspace click explicitly chooses its own method',()=>{
  const ctx=load(['experiment-core','experiments','experiment-summary']);
  const run={did:{},arms:[{id:'a',name:'对照'},{id:'b',name:'实验'}],overview:{didPairs:[
    {split:true,control:'a',treatment:'b',values:{cost:{effect:4,reference:100}}}]}};
  const html=ctx.externalDirectionBadge(run);
  assert.match(html,/data-summary-source="external" data-summary-method="did" data-summary-pair="\[true,&quot;a&quot;,&quot;b&quot;\]"/);
  const ext={summaryMethod:'did'},workspace={summaryMethod:'ordinary'};
  const entry={querySelector:s=>({dataset:s.includes('fallback')?workspace:ext})};
  assert.equal(ctx.directorySummary(entry),ext);
  assert.equal(ctx.directorySummary(entry,{closest:()=>true}),workspace);
});
test('a CPA trend preset identifies the separate primary metric for overview and citation',()=>{
  const ctx=load(['experiment-core','revenue','did','segment-model','segments','group-report','experiments','analysis-templates']);
  const api=runInContext('analysisTemplates',ctx);
  const stage={number:1,placements:['feed'],expStart:'2026-12-01',analysisMetric:'cost'};
  const scope=ctx.reportPlacementScope('one',17,stage);
  api.apply(scope,api.presets[1]);
  assert.match(api.toolbar(scope,stage,'ordinary'),/模板趋势 CPA · 概览与引用主指标 消耗/);
  assert.equal(stage.analysisMetric,'cost');
});
test('finishing one feedback item leaves the remaining filtered queue visible and offers a one-time link',async()=>{
  const panels={},events={};
  const {globals,form}=feedbackFixture({feedbackKey:'b',version:'old'},events);
  let items=['a','b'].map(id=>({id,text:'反馈'+id,meetingDate:'2026-12-11',owner:'Rex',status:'待跟进',updatedAt:'old',updates:[]}));
  const fields={...items[1],status:'已处理',owner:'Lee'};
  const ctx=load(['workflow','pool-filters','feedback'],{rows:[],databaseRecords:()=>items,writeCollections:async data=>{items=data.feedback;},
    ...globals,events,FormData:class{get(k){return fields[k];}},$:s=>panels[s]??={},render(){},toast(){},icon:()=>''});
  runInContext("feedbackFilter.owner=['Rex']",ctx);
  await ctx.events.submit({target:form,preventDefault(){}});
  ctx.renderFeedback();
  assert.equal(runInContext('feedbackFilter.status.join()+"/"+feedbackFilter.owner.join()',ctx),'待跟进,跟进中/Rex');
  const list=panels['#feedback-results'];
  assert.match(list.innerHTML,/剩余 1 条[\s\S]*查看已处理项[\s\S]*反馈a/);
  ctx.drawFeedbackResults();assert.doesNotMatch(list.innerHTML,/查看已处理项|反馈b/);
});
test('a follow-up with no eligible assignee disables submission and can transfer the draft to feedback',()=>{
  const transfer={},form={elements:{action:{value:'复核数据',focus(){}},review:{value:'2026-12-14'}},querySelector:()=>transfer};
  let html,feedback;
  const ctx=load(['report-reference'],{activityUuid:()=>1,assignmentPeople:()=>[],storedDemandOwners:()=>[],dhead:()=>'',
    openDialog:text=>html=text,feedbackForm:(item,id,back,draft)=>feedback={id,...draft},revDay:()=>'',rows:[]});
  ctx.document.getElementById=()=>form;ctx.canRecordExperiment=()=>true;
  const args=[{id:7},null,{segment:1,places:[],lines:['测试']},null,'follow'];
  ctx.openReference(...args);
  assert.match(html,/没有可选跟进人[\s\S]*data-ref-feedback[\s\S]*type="submit" class="primary" disabled/);
  transfer.onclick();assert.deepEqual(feedback,{id:7,text:'复核数据',dueDate:'2026-12-14'});
  ctx.workspaceState.access.publicReadOnly=true;
  ctx.openReference(...args);assert.doesNotMatch(html,/data-ref-feedback/);
});
test('Gantt form creation can be undone once and protects later edits, workspace changes and read-only access',async()=>{
  const row={id:1,title:'跨月',planStart:'',planEnd:'',logs:[]};
  const fields={planStart:'2026-12-31',planEnd:'2027-01-03'},button={};
  let undo;
  const ctx=load(['workflow','drag'],{rows:[row],FormData:class{get(k){return fields[k];}},
    dialog:{close(){}},render(){},toast:(message,action)=>{if(action)undo=action;},
    save:async rows=>{ctx.rows=rows;return true;}});
  ctx.document.querySelector=()=>null;
  runInContext("ganttEntry={company:companyId,kind:'dev',candidates:rows}",ctx);
  const form={id:'gantt-entry',elements:{target:{value:'1'}},querySelector:()=>button};
  await ctx.events.submit({target:form,preventDefault(){}});
  const current=ctx.rows[0];
  assert.equal(current.planEnd,fields.planEnd);
  ctx.companyId='other';await undo.run();assert.equal(ctx.rows[0],current);
  ctx.companyId='one';ctx.workspaceState.access.publicReadOnly=true;
  await undo.run();assert.equal(ctx.rows[0],current);
  ctx.workspaceState.access.publicReadOnly=false;
  ctx.rows=[{...current,updated:'later'}];await undo.run();assert.equal(ctx.rows[0].updated,'later');
  ctx.rows=[current];await undo.run();assert.equal(ctx.rows[0].planEnd,'');
  await undo.run();assert.equal(ctx.rows[0].logs.length,2);
});

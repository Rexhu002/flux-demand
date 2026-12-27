import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {feedbackFixture} from './feedback-fixture.mjs';

function page(module){
  const events={},access={},dialog={open:true,dataset:{},close(){this.open=false;},querySelector:()=>({focus(){}})};
  let key=0;
  const app=vm.createContext({
    workspaceState:{access},rows:[{id:17,title:'试验'}],dialog,events,window:{addEventListener(){}},
    document:{addEventListener:(name,fn)=>events[name]=fn,querySelector:()=>app.form,getElementById:()=>null},
    openDialog:html=>{app.html=html;app.dialog.open=true;delete app.dialog.dataset.returnDemand;},
    esc:value=>String(value??'').replaceAll('"','&quot;'),assignmentSelect:()=>'<select name="owner"></select>',
    dhead:()=>'',activityUuid:()=>String(++key),reportToday:()=>'2096-02-28',
    revDay:(date,days)=>new Date(Date.parse(date)+days*86400000).toISOString().slice(0,10),
    toast(){},render(){},details(){},FormData:class{get(name){return app.fields[name];}},
    eventsSent:0,fetch:()=>{app.eventsSent++;throw Error('unexpected network call');}
  });
  vm.runInContext(readFileSync(new URL('../dist/'+module+'.js',import.meta.url),'utf8'),app);
  return app;
}

function meeting(){
  const app=page('feedback');
  const ui=feedbackFixture({feedbackKey:'1',version:'',back:'17'},app.events);
  const {form,error,button}=ui;
  Object.assign(app,ui.globals,{ui,form,error,button,records:[],fields:{text:'建议一',demandId:'17',meetingDate:'2096-02-27',meeting:'试验会',owner:'A',dueDate:'2096-03-01'},
    writeCollections:async data=>{app.records=data.feedback;},databaseRecords:()=>app.records,
    submit:()=>app.events.submit({target:form,preventDefault(){},submitter:{hasAttribute:k=>k==='data-feedback-continue'}})});
  app.feedbackForm(null,17,17);
  return app;
}

test('only a confirmed new feedback save continues, with a fresh key and the original detail return path',async()=>{
  const app=meeting();
  assert.match(app.html,/data-feedback-continue/);
  const initial=app.html,write=app.writeCollections;
  let release;
  app.writeCollections=async data=>{await new Promise(resolve=>{release=resolve;});await write(data);};
  const saving=app.submit();
  assert.equal(app.ui.body.inert,true);assert.equal(app.ui.fields.disabled,true);
  assert.equal(app.button.disabled,true);assert.equal(app.ui.another.disabled,true);
  assert.equal(app.form.getAttribute('aria-busy'),'true');
  assert.equal(app.document.activeElement,app.ui.status);assert.equal(app.ui.status.hidden,false);
  await app.submit();
  assert.equal(app.html,initial);
  release();await saving;
  assert.equal(app.records.length,1);assert.equal(app.dialog.dataset.returnDemand,'17');
  assert.match(app.html,/data-feedback-key="2"/);
  assert.match(app.html,/value="17" selected/);assert.match(app.html,/value="2096-02-27"/);
  assert.match(app.html,/value="试验会"/);assert.doesNotMatch(app.html,/建议一|2096-03-01|value="A"/);
  assert.equal(app.eventsSent,0);
  app.feedbackForm(app.records[0]);assert.doesNotMatch(app.html,/data-feedback-continue/);
  app.feedbackForm(null);assert.doesNotMatch(app.html,/试验会|2096-02-27|value="17" selected/);
});

test('private context keeps the link and date without copying the meeting name or the note',async()=>{
  const app=meeting();
  app.rows[0].visibility='private';
  await app.submit();
  assert.match(app.html,/value="17" selected/);assert.match(app.html,/value="2096-02-27"/);
  assert.doesNotMatch(app.html,/建议一|试验会/);
  assert.equal(app.records[0].meeting,'试验会');
});

test('feedback shortcuts only fill dates, and invalid, failed or read-only saves never advance',async()=>{
  const app=meeting(),initial=app.html;
  const preset={form:app.form,dataset:{feedbackDays:'1'},hasAttribute:name=>name==='data-feedback-days'};
  app.events.click({target:{closest:()=>preset}});
  assert.equal(app.form.elements.dueDate.value,'2096-02-29');
  app.fields.dueDate='2096-02-30';await app.submit();assert.match(app.error.textContent,/日期/);
  app.fields.dueDate='';app.rows.length=0;await app.submit();assert.match(app.error.textContent,/关联需求/);
  app.rows.push({id:17});app.writeCollections=async()=>{throw Error('冲突');};
  await app.submit();assert.equal(app.error.textContent,'冲突');
  assert.equal(app.ui.body.inert,false);assert.equal(app.ui.fields.disabled,false);
  assert.equal(app.form.hasAttribute('aria-busy'),false);assert.equal(app.ui.status.hidden,true);
  assert.equal(app.button.disabled,false);assert.equal(app.ui.another.disabled,false);
  assert.equal(app.html,initial);assert.equal(app.records.length,0);
  app.workspaceState.access.publicReadOnly=true;
  app.writeCollections=async()=>assert.fail('read-only write');
  await app.submit();app.feedbackForm(null);
  assert.doesNotMatch(app.html,/type="submit"|data-feedback-days/);
});

function reminder(){
  const app=page('assistant'),item={key:'k',title:'复查',bucket:'today',status:'open',reviewAt:'',followups:[]};
  const submit={},error={},finish={};
  const form={id:'as-followup-form',dataset:{key:'k',originalReview:''},elements:{note:{value:'已核对'},review:{value:'',defaultValue:''}},
    querySelector:k=>({'[type=submit]':submit,'[role=alert]':error,'[data-as-finish]':finish})[k]};
  Object.assign(app,{item,form,error,finish,Event:class{},writes:0,
    assistantCurrent:()=>[item],canUseWorkAssistant:()=>true,assistantSave:async value=>{app.writes++;Object.assign(item,value);},
    renderAssistant(){},assistantUpdateCount(){}});
  const field=form.elements.review;
  Object.assign(field,{form,name:'review',dispatchEvent:()=>app.events.input({target:field})});
  app.openAssistantFollowup(item);
  return app;
}

test('an explicit finish appends once and closes only the pending reminder, never bypassing a changed schedule or permission',async()=>{
  const app=reminder(),{item,form}=app;
  assert.match(app.html,/data-watch-draft/);assert.match(app.html,/data-as-finish/);
  item.bucket='waiting';await app.submitAssistantFollowup(form,true);
  assert.equal(app.writes,0);assert.match(app.error.textContent,/已更新/);
  item.bucket='today';item.reviewAt='2096-02-29T01:00:00Z';await app.submitAssistantFollowup(form,true);
  assert.equal(app.writes,0);
  item.reviewAt='';app.canUseWorkAssistant=()=>false;await app.submitAssistantFollowup(form,true);assert.equal(app.writes,0);
  app.canUseWorkAssistant=()=>true;
  app.events.submit({target:form,preventDefault(){},submitter:{hasAttribute:name=>name==='data-as-finish'}});
  await new Promise(setImmediate);
  assert.equal(app.writes,1);assert.equal(item.status,'done');assert.equal(item.followups.length,1);
  assert.equal(item.followups[0].note,'已核对');assert.equal(app.eventsSent,0);
  item.bucket='handled';app.openAssistantFollowup(item);assert.doesNotMatch(app.html,/data-as-finish|data-as-review-days/);
});

test('review presets are editable Beijing times and cannot be silently discarded by finish',async()=>{
  const app=reminder(),{item,form}=app;
  for(const invalid of ['2096-02-30T09:00','2000-01-01T09:00']){
    form.elements.review.value=invalid;
    await app.submitAssistantFollowup(form);assert.match(app.error.textContent,/复查/);
  }
  app.events.click({target:{closest:()=>({form,dataset:{asReviewDays:'1'}})}});
  assert.equal(form.elements.review.value,'2096-02-29T09:00');assert.equal(app.finish.hidden,true);
  await app.submitAssistantFollowup(form,true);assert.equal(app.writes,0);
  form.elements.review.value='2096-02-29T10:30';
  await app.submitAssistantFollowup(form);
  assert.equal(app.writes,1);assert.equal(item.reviewAt,'2096-02-29T02:30:00.000Z');
  assert.equal(item.status,'open');assert.equal(item.followups[0].reviewAt,item.reviewAt);
});

test('workday shortcuts respect the China calendar, including makeup weekends, and keep manual times editable',()=>{
  const calendar=readFileSync(new URL('../dist/china-calendar.js',import.meta.url),'utf8');
  const feedback=meeting(),assistant=reminder();
  vm.runInContext(calendar,feedback);vm.runInContext(calendar,assistant);
  const tomorrowOrNext=[
    ['2026-12-11','2026-12-14',true],
    ['2026-09-30','2026-10-08',true],
    ['2026-02-14','2026-02-24',true],
    ['2026-09-18','2026-09-20',true],
    ['2026-10-09','2026-10-10',false],
    ['2026-12-14','2026-12-15',false]
  ];
  for(const [today,next,extra] of tomorrowOrNext){
    feedback.reportToday=assistant.reportToday=()=>today;
    assert.equal(feedback.chinaNextWorkday(today),next);
    feedback.feedbackForm(null);
    assistant.openAssistantFollowup(assistant.item);
    assert.equal(feedback.html.includes('下个工作日'),extra);
    assert.equal(assistant.html.includes('下个工作日'),extra);
    const days=extra?'workday':'1';
    feedback.events.click({target:{closest:()=>({form:feedback.form,dataset:{feedbackDays:days},hasAttribute:name=>name==='data-feedback-days'})}});
    assert.equal(feedback.form.elements.dueDate.value,next);
    const pick=form=>assistant.events.click({target:{closest:()=>({form,dataset:{asReviewDays:days}})}});
    pick(assistant.form);
    assert.equal(assistant.form.elements.review.value,next+'T09:00');
    const due={dispatchEvent(){this.preview=true;}};
    const creation={id:'as-reminder-form',elements:{due}};
    pick(creation);
    assert.equal(due.value,next+'T09:00');assert.equal(due.preview,true);
    due.disabled=true;due.value='';pick(creation);
    assert.equal(due.value,'');
  }
  assert.equal(assistant.writes,0);assert.equal(feedback.records.length,0);
});

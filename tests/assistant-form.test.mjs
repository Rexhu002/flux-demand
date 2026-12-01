import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

function previewForm(){
  const row={id:11}, pairs=[
    {key:'nav',sid:'B',controlSid:'A',placement:'导航',label:'B · A / B · 导航'},
    {key:'card',sid:'B',controlSid:'A',placement:'推荐卡',label:'B · A / B · 推荐卡'}
  ];
  const handlers={},ctx=vm.createContext({document:{addEventListener:(type,fn)=>{(handlers[type]??=[]).push(fn)}},window:{addEventListener(){}},rows:[row],esc:String,runNumber:()=>2});
  vm.runInContext(readFileSync(new URL('../dist/assistant.js',import.meta.url),'utf8'),ctx);
  ctx.assistantPairs=r=>r?pairs:[];
  ctx.assistantDayProgress=(reminder)=>{
    assert.equal(reminder.segment,2);
    return {count:reminder.placement==='导航'?4:1,closed:!!row.closed};
  };
  const headline={},detail={},submit={};
  const controls={'[data-as-date-fields]':{},'[data-as-days-fields]':{},'[type=submit]':submit,'[data-as-preview]':{querySelector:s=>s==='strong'?headline:detail}};
  const form={id:'as-reminder-form',dataset:{},querySelector:s=>controls[s],elements:{}};
  for(const [name,value] of Object.entries({trigger:'days',demandId:'11',pair:'',minDays:'3',due:'2099-03-12T09:00'}))form.elements[name]={form,name,value};
  const send=(name,type)=>{for(const fn of handlers[type])fn({target:form.elements[name]})};
  return {ctx,form,headline,detail,submit,send,row};
}

test('time preview follows date changes and shows a passed time as immediately actionable',()=>{
  const {ctx,form,headline,detail,submit,send}=previewForm();
  form.elements.trigger.value='date';ctx.assistantUpdateForm(form);
  assert.match(headline.textContent,/2099-03-12 09:00/);
  assert.match(detail.textContent,/北京时间.*等待提醒/);
  assert.equal(submit.disabled,false);
  form.elements.due.value='';send('due','input');assert.equal(submit.disabled,true);
  form.elements.due.value='2000-03-12T09:00';send('due','input');assert.match(headline.textContent,/保存后进入待处理/);
});

test('a reused SID requires a placement, and progress changes when the selected pair or threshold changes',()=>{
  const {ctx,form,headline,detail,submit,send,row}=previewForm();
  ctx.assistantUpdateForm(form,'B');
  assert.equal(submit.disabled,true);
  form.elements.pair.value='card';send('pair','change');
  assert.equal(submit.disabled,false);
  assert.match(headline.textContent,/已有 1 个完整日，再有 2 天出数时提醒/);
  assert.match(detail.textContent,/第 2 段 · 对照 A \/ 实验 B · 推荐卡/);
  form.elements.pair.value='nav';send('pair','change');assert.match(headline.textContent,/进入待处理/);
  row.closed=true;form.elements.minDays.value='5';send('minDays','input');
  assert.equal(submit.disabled,true);assert.match(headline.textContent,/实验段已结束，共有 4 个完整日/);
});

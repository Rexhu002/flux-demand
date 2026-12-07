import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const today='2026-12-01',yesterday='2026-11-30',now=Date.parse(today+'T10:00:00+08:00');
const row={id:17,title:'推荐页竞价',owner:'陈青',state:'实验中'};
function assistant(evidence=[]){
  const ctx=vm.createContext({
    document:{addEventListener(){}},window:{addEventListener(){}},homeAgenda:()=>[],
    reportToday:()=>today,revDay:()=>yesterday,runNumber:()=>2,yesterdayEvidence:()=>evidence,
    companyProfile:{metricLabel:'消耗',threshold:8},groupNumber:(n,u='')=>n+u
  });
  vm.runInContext(readFileSync(new URL('../dist/assistant.js',import.meta.url),'utf8'),ctx);
  return ctx;
}

test('an adverse result explains the observed group change, comparison basis, threshold and next step',()=>{
  const ctx=assistant([{id:17,date:yesterday,segment:2,sid:'B',controlSid:'A',placement:'推荐卡',armName:'新排序',
    change:-12.4,basis:'按实际入组量折算',state:'指标异动'}]);
  const [item]=ctx.assistantInbox([row],[],'',today,now);
  assert.equal(item.sourceLabel,'实验监控');assert.equal(item.statusLabel,'待处理');
  assert.match(item.reason,/-12.4%.*按实际入组量折算.*8%/);
  assert.match(item.when,/2026-11-30/);assert.match(item.nextStep,/分组明细/);
});
test('a moved demand takes its snoozed automatic reminder to its current owner; a personal reminder keeps its owner',()=>{
  const ctx=assistant();
  const saved=[
    {kind:'rule',id:'rule1',ruleKey:'legacy-key',status:'open',demandId:17,owner:'李明',title:'核对原分组',snoozeUntil:new Date(now).toISOString()},
    {kind:'date',id:'personal',status:'open',demandId:17,owner:'李明',title:'写复盘',dueAt:new Date(now).toISOString()}
  ];
  const [handoff]=ctx.assistantInbox([row],saved,'陈青',today,now);
  assert.equal(handoff.id,'rule1');assert.equal(handoff.owner,'陈青');
  assert.match(handoff.when,/10:00 再次提醒/);
  const oldOwner=ctx.assistantInbox([row],saved,'李明',today,now);
  assert.deepEqual(Array.from(oldOwner,i=>i.id),['personal']);
});
test('waiting sorts by next trigger and handled sorts by last action; a closed unready segment has a reason',()=>{
  const ctx=assistant();ctx.assistantDayProgress=()=>({count:3,closed:true});
  const date=(id,hour)=>({kind:'date',id,status:'open',title:id,dueAt:today+'T'+hour+':00:00+08:00'});
  const items=ctx.assistantInbox([row],[
    date('later',15),date('earlier',11),
    {...date('old',11),status:'ignored',updatedAt:'2026-11-29T08:00:00Z'},
    {...date('recent',11),status:'done',updatedAt:'2026-11-30T08:00:00Z'},
    {id:'closed',kind:'days',status:'open',title:'观察',demandId:17,segment:1,minDays:7}
  ],'',today,now);
  assert.deepEqual(Array.from(items,i=>i.id),['earlier','later','recent','old','closed']);
  assert.equal(items[2].statusLabel,'已完成');assert.match(items[2].when,/11-30 16:00/);
  assert.equal(items[4].statusLabel,'条件已结束');assert.match(items[4].when,/3 \/ 7.*本段已结束/);
});

test('each co-owner sees the demand reminder while a personal reminder stays with its assignee',()=>{
  const ctx=assistant();
  const shared={...row,owners:['王一','赵二'],owner:'王一、赵二'};
  const saved=[
    {kind:'rule',id:'rule1',ruleKey:'legacy-key',status:'open',demandId:17,owner:'陈青',title:'核对分组'},
    {kind:'date',id:'personal',status:'open',demandId:17,owner:'王一',title:'个人复盘',dueAt:new Date(now).toISOString()}
  ];
  const ids=owner=>Array.from(ctx.assistantInbox([shared],saved,owner,today,now),item=>item.id).sort();
  assert.deepEqual(ids('王一'),['personal','rule1']);
  assert.deepEqual(ids('赵二'),['rule1']);
  assert.deepEqual(ids('陈青'),[]);
  assert.deepEqual(ids('王一、赵二'),[]);
});

test('independent switches and threshold overrides decide which automatic evidence reaches the inbox',()=>{
  const ctx=assistant(),settings={id:'assistant-rule-settings',kind:'ruleSettings',agenda:false,metrics:true,quality:true,threshold:null};
  ctx.yesterdayEvidence=(_rows,_day,profile)=>['待出数',profile.threshold<=12?'指标异动':'已核对'].map((state,index)=>({
    id:17,date:yesterday,segment:2,sid:String(index),state,change:-12,basis:'等流量',reason:state}));
  const manual={id:'mine',kind:'date',title:'跟进排期',status:'open',dueAt:new Date(now).toISOString()};
  const titles=patch=>Array.from(ctx.assistantInbox([row],[{...settings,...patch},manual],'',today,now),i=>i.title).sort();
  assert.deepEqual(titles({metrics:false}),['推荐页竞价 · 待出数','跟进排期'].sort());
  assert.deepEqual(titles({quality:false}),['推荐页竞价 · 指标异动','跟进排期'].sort());
  assert.deepEqual(titles({quality:false,threshold:15}),['跟进排期']);
});

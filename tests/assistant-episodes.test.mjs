import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

function workspace(){
  const ctx=vm.createContext({document:{addEventListener(){}},window:{addEventListener(){}},URL,Intl});
  for(const file of ['experiment-core','china-calendar','workflow','did','segment-model','segments','experiments','revenue','reports','group-report','demand-daily','workspace-profile','home','assistant']){
    vm.runInContext(readFileSync(new URL('../dist/'+file+'.js',import.meta.url),'utf8'),ctx);
  }
  vm.runInContext("companyProfile={primary_metric:'cost',metricLabel:'消耗',threshold:10};reportToday=()=> '2026-12-10';",ctx);
  ctx.inbox=(records,saved=[],day='2026-12-08',at=Date.parse(day+'T10:00:00+08:00'))=>ctx.assistantInbox(records,saved,'',day,at);
  return ctx;
}
const dt=n=>'2026-12-'+String(n).padStart(2,'0');
const sample=(n,spend,base=1000,traffic=[200,100])=>({date:dt(n),values:[500,300,120,60,base,spend,50,20],traffic,updatedAt:'2026-12-10T09:01:00+08:00'});
function makeRow(days,id=1,placement='推荐'){
  return {id,title:'实验'+id,created:'2026-12-01',owner:'甲',state:'实验中',logs:[],sid:'B',launchDate:dt(1),
    experimentArms:[{role:'control',sid:'A',name:'基线'},{role:'treatment',sid:'B',name:'新策略'}],
    metricGroups:[{name:'新策略',controlSid:'A',sid:'B',placement,controlShare:70,share:30,days}]};
}
test('episodes join successive adverse observations, distinguish a gap, require a comparable recovery, retain history and start a new recurrence',()=>{
  const ctx=workspace(),row=makeRow([sample(1,0),sample(2,200),sample(3,0),sample(5,100),sample(6,600),sample(7,300)]);
  const lookup=day=>ctx.inbox([row],[],dt(day)).filter(r=>r.episode);
  const early=lookup(4);
  assert.equal(early.length,1);assert.equal(early[0].episode.firstDate,dt(2));assert.equal(early[0].episode.consecutiveDays,2);
  assert.equal(early[0].focusDate,undefined);
  const stale=lookup(5);assert.equal(stale.length,1);assert.equal(stale[0].episode.phase,'awaiting-data');assert.equal(stale[0].bucket,'today');
  const continued=lookup(6)[0];assert.equal(continued.key,early[0].key);assert.equal(continued.episode.affectedDays,3);assert.equal(continued.episode.consecutiveDays,1);
  const [newer,older]=lookup(8);
  assert.equal(newer.episode.firstDate,dt(7));assert.equal(older.episode.phase,'recovered');assert.equal(older.episode.recoveredAt,dt(6));
  assert.match(older.reason,/20%/);assert.equal(older.bucket,'handled');assert.notEqual(older.key,newer.key);
});
test('impact estimates normalize to treatment traffic, rank by amount and omit an amount for non-spend metrics',()=>{
  const ctx=workspace(),large=makeRow([sample(7,300)],1),small=makeRow([sample(7,100,260)],2);
  const cards=ctx.inbox([small,large]).filter(r=>r.episode);
  assert.deepEqual(Array.from(cards,r=>r.demandId),[1,2]);assert.deepEqual(Array.from(cards,r=>r.episode.impactYuan),[200,30]);
  assert.match(cards[0].episode.impactBasis,/实际入组/);
  const estimate=sample(7,100);delete estimate.traffic;
  assert.match(ctx.inbox([makeRow([estimate])])[0].episode.impactBasis,/计划流量/);
  vm.runInContext("companyProfile={primary_metric:'cpa',metricLabel:'CPA',threshold:10}",ctx);
  assert.equal(ctx.inbox([makeRow([sample(7,1000)])])[0].episode.impactYuan,null);
});
test('a switch preserves the old episode without announcing recovery or counting switch day; placements stay independent',()=>{
  const ctx=workspace(),row=makeRow([sample(5,0),sample(6,110),sample(7,110)]);
  row.sidStart=dt(5);row.launchDate=dt(5);row.segmentHistory=[{...makeRow([sample(3,0),sample(4,0),sample(5,0)]),number:1,closed:dt(5)}];
  row.metricGroups.push({...row.metricGroups[0],placement:'详情',days:[sample(7,100)]});
  const items=ctx.inbox([row]).filter(r=>r.episode);
  assert.equal(items.length,3);
  const old=items.find(r=>r.segment===1),current=items.filter(r=>r.segment===2);
  assert.equal(old.episode.phase,'ended');assert.equal(old.episode.lastDate,dt(4));assert.equal(old.episode.recoveredAt,'');
  assert.deepEqual(Array.from(current,r=>r.episode.firstDate).sort(),[dt(6),dt(7)]);
});
test('legacy daily decisions and snoozes attach once; a manual focus and review survive canonical identity, recovery takes precedence',()=>{
  const ctx=workspace(),row=makeRow([sample(6,100),sample(7,100),sample(8,500)]);
  const key=n=>JSON.stringify([1,'evidence',dt(n),1,'A','B','推荐','指标异动']);
  const reviewAt=dt(8)+'T12:00:00+08:00',now=Date.parse(reviewAt);
  const actions=[{id:'old',kind:'rule',ruleKey:key(6),status:'ignored',owner:'甲',demandId:1,updatedAt:dt(6)},
    {id:'new',kind:'rule',ruleKey:key(7),status:'open',owner:'甲',demandId:1,updatedAt:dt(7),followups:[{reason:'与研发核对分配'}],focusDate:dt(8),reviewAt}];
  const get=(day,at)=>ctx.inbox([row],actions,dt(day),at);
  assert.equal(get(8,now-1).length,1);
  const first=get(8,now-1)[0];assert.equal(first.bucket,'waiting');assert.equal(first.statusLabel,'待复查');
  assert.equal(first.id,'new');assert.equal(first.focusDate,dt(8));assert.equal(first.followups.length,1);
  const due=get(8,now)[0];assert.equal(due.bucket,'today');assert.match(due.when,/到期复查/);
  actions[1].reviewAt=dt(9)+'T23:00:00+08:00';
  const recovered=get(9,now+86400000)[0];assert.equal(recovered.bucket,'handled');assert.equal(recovered.statusLabel,'已恢复');
});

test('merging older evidence days preserves both follow-up histories and explicit focus',()=>{
  const ctx=workspace(),row=makeRow([sample(6,100),sample(7,100)]);
  const note=n=>({at:dt(n)+'T08:00:00Z',note:'核对 '+n,reviewAt:''});
  const entry=n=>({id:'r'+n,kind:'rule',demandId:row.id,ruleKey:JSON.stringify([row.id,'evidence',dt(n),1,'A','B','推荐','指标异动']),
    status:'open',owner:row.owner,updatedAt:note(n).at,followups:[note(n)]});
  const [card]=ctx.inbox([row],[{...entry(6),focusDate:dt(8)},entry(7)]);
  assert.deepEqual(Array.from(card.followups,n=>n.note),['核对 6','核对 7']);
  assert.equal(card.focusDate,dt(8));assert.equal(card.id,'r7');
  assert.ok(!ctx.inbox([row])[0].focusDate);
});

test('granular metric rules require the same placement and consecutive complete days satisfying both indicators',()=>{
  const ctx=workspace(),settings={id:'assistant-rule-settings',kind:'ruleSettings',agenda:false,metrics:true,quality:false,
    off:['zero'],threshold:8,placement:'推荐',streak:3,cpa:5};
  // Exposure-normalised cost falls 20%, while cost per conversion rises from 20 to 40.
  function adverse(day){
    const obs=sample(day,400);
    obs.values[7]=10;
    return obs;
  }
  const row=makeRow([1,2,3,4].map(adverse));
  const hits=(opts,day=5)=>ctx.inbox([row],[{...settings,...opts}],dt(day)).filter(i=>i.bucket==='today');
  assert.equal(hits({},4).length,0,'launch day is excluded');
  assert.equal(hits({}).length,1);
  assert.match(hits({})[0].reason,/连续 3 个完整日/);
  assert.equal(hits({placement:'其他版位'}).length,0);
  assert.equal(hits({cpa:110}).length,0);
  row.metricGroups[0].days=[2,4,5].map(adverse);
  assert.equal(hits({},6).length,0,'a missing day breaks the streak');
  row.metricGroups[0].days=[sample(4,0)];
  assert.equal(hits({}).length,0,'zero spend has its own switch');
  assert.equal(hits({off:['change'],placement:'其他版位'}).length,1);
});
test('overdue threshold and individual agenda switches preserve acknowledged multi-trigger reminders',()=>{
  const ctx=workspace();
  const settings={id:'assistant-rule-settings',kind:'ruleSettings',agenda:true,metrics:false,quality:false,threshold:null,off:['sid'],overdueDays:3};
  const row={id:10,title:'调整策略',owner:'甲',logs:[],state:'开发中',planEnd:dt(3),sidStart:dt(6)};
  assert.equal(ctx.inbox([row],[settings],dt(5)).length,0);
  const [item]=ctx.inbox([row],[settings],dt(6));
  assert.match(item.reason,/待确认进度/);
  assert.doesNotMatch(item.reason,/分组生效/);
  const [previous]=ctx.inbox([row],[],dt(6));
  assert.equal(item.ruleKey,previous.ruleKey);
});

test('a non-breach across a missing or incomparable day is not a confirmed recovery; backfill reconciles the same episode',()=>{
  const ctx=workspace(),row=makeRow([sample(6,400),sample(8,500)]);
  const read=()=>ctx.inbox([row],[],dt(9)).find(r=>r.episode);
  const gap=read();
  assert.equal(gap.statusLabel,'恢复待核对');
  assert.equal(gap.bucket,'today');
  assert.equal(gap.episode.recoveredAt,'');
  assert.match(gap.reason,/2026-12-08.*未越线/);
  assert.match(gap.reason,/2026-12-07.*缺/);
  assert.equal(gap.evidenceDate,dt(8));
  row.metricGroups[0].days.push(sample(7,500,0));
  assert.equal(read().statusLabel,'恢复待核对','zero control makes the intervening change unknowable');
  row.metricGroups[0].days[2]=sample(7,420);
  const restored=read();
  assert.equal(restored.key,gap.key);
  assert.equal(restored.statusLabel,'已恢复');
  assert.equal(restored.episode.recoveredAt,dt(8));
});

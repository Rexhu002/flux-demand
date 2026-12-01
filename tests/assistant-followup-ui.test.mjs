import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../dist/assistant.js',import.meta.url),'utf8');
function page(item){
  const ctx=vm.createContext({document:{addEventListener(){}},window:{addEventListener(){}},reportToday:()=>'2026-12-01',rows:[],groupNumber:(n,s)=>n+s,esc:v=>String(v).replaceAll('<','&lt;')});
  vm.runInContext(source,ctx);
  Object.assign(ctx,{assistantCurrent:()=>[item],canUseWorkAssistant:()=>true,assistantSave:async next=>Object.assign(item,next),renderAssistant(){},assistantUpdateCount(){},toast(){}});
  return ctx;
}
function followupForm(note,value,initial){
  const controls={'[type=submit]':{disabled:false},'[role=alert]':{}};
  return {dataset:{key:'k',originalReview:initial},elements:{note:{value:note},review:{value}},querySelector:k=>controls[k]};
}

test('follow-ups append to the history, keep existing reviews and retain drafts on save errors',async()=>{
  const item={key:'k',status:'open',bucket:'today',focusDate:'',reviewAt:'2040-04-30T01:00:00.000Z',followups:[{at:'2026-11-30T02:00:00Z',note:'核对流量',reviewAt:''}]};
  const app=page(item);
  const f=followupForm('保持当前流量','2040-04-30T09:00',item.reviewAt);
  await app.submitAssistantFollowup(f);
  assert.equal(item.followups.length,2);assert.equal(item.followups[0].note,'核对流量');
  assert.equal(item.followups[1].reviewAt,item.reviewAt);assert.equal(item.followups[1].note,'保持当前流量');
  const button={disabled:false};await app.toggleAssistantFocus(button,item);
  assert.equal(item.focusDate,'2026-12-01');assert.equal(item.reviewAt,'2040-04-30T01:00:00.000Z');
  await app.toggleAssistantFocus({disabled:false},item);assert.equal(item.focusDate,'');
  const retry=followupForm('更新判断','2040-05-01T09:00',item.reviewAt);
  app.assistantSave=async()=>{throw Error('跨页编辑冲突')};
  await app.submitAssistantFollowup(retry);
  assert.equal(item.followups.length,2);assert.equal(retry.elements.note.value,'更新判断');
  assert.equal(retry.querySelector('[type=submit]').disabled,false);assert.match(retry.querySelector('[role=alert]').textContent,/冲突/);
});

test('recovered episodes show their own status, bounded observation window and optional impact estimate',()=>{
  const item={key:'k',episode:{phase:'recovered',firstDate:'2026-11-28',lastDate:'2026-11-29',affectedDays:2,consecutiveDays:2,recoveredAt:'2026-11-30',impactYuan:100,impactBasis:'按入组流量估算'}};
  const app=page(item);
  assert.match(app.assistantEpisode(item),/指标已恢复/);assert.match(app.assistantEpisode(item),/连续 2 个完整日/);
  assert.match(app.assistantEpisode(item),/2026-11-29 估算消耗缺口/);
  item.episode.impactYuan=null;assert.doesNotMatch(app.assistantEpisode(item),/估算消耗缺口/);
  assert.equal(app.assistantIsFocus({bucket:'handled',focusDate:'2026-12-01'}),false);
});

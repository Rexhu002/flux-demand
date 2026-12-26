'use strict';

function standupChanges(row, reminders, start, end, date) {
  const inWindow = value => Date.parse(value) > start && Date.parse(value) <= end;
  const updates = new Set();
  for (const log of row.logs || []) {
    if (!inWindow(log.at) || !log.text) continue;
    const progressDate = /^填写需求日报 (\d{4}-\d{2}-\d{2})$/.exec(log.text)?.[1];
    const note = progressDate && row.dailyProgress?.find(item => item.date === progressDate);
    if(!note){updates.add(log.text);continue;}
    const progress=[note.progress,note.decision].filter(Boolean);
    if(!progress.length)progress.push(note.plan||note.design||log.text);
    for(const line of progress)updates.add(line);
  }
  if (!updates.size && inWindow(row.created)) updates.add('创建需求');
  else if (!updates.size && inWindow(row.updated)) updates.add('需求已更新');

  for (const item of reminders) {
    if (!inWindow(item.updatedAt)) continue;
    if (item.status === 'done') updates.add('已完成提醒「' + item.title + '」');
    else if (item.status === 'ignored') updates.add('已忽略提醒「' + item.title + '」');
    else if (item.snoozeUntil) updates.add('提醒「' + item.title + '」已推迟至 ' + assistantTime(item.snoozeUntil));
  }
  const stage = activeSegment(row);
  const groups = standupCurrentGroups(stage);
  const observations=[];
  const key=(place,sid,day)=>JSON.stringify([place||'',sid,day]);
  const matched=new Set();
  for(const group of groups){
    const days=standupDays(stage,group,date);
    observations.push(...days);
    if(!stage.sidDaily?.length||group.custom)continue;
    for(const sid of [group.controlSid,group.sid].flatMap(partitionSidMembers)){
      for(const day of days)matched.add(key(group.placement,sid,day.date));
    }
  }
  // A derived SID pair carries the natural-day cutoff. A corrected source
  // can arrive later, and only matters if the pair is currently eligible.
  for(const d of stage.sidDaily||[]){
    if(matched.has(key(d.placement,d.sid,d.date))&&!savedBeforeDayEnd(d))observations.push(d);
  }
  observations.push(...completeSpendDays(stage));
  const dates = new Set();
  for (const sample of observations) {
    if (inWindow(sample.updatedAt) || inWindow(sample.confirmedAt)) dates.add(sample.date);
  }
  if (dates.size) {
    const sorted = [...dates].sort();
    const range = sorted.length === 1 ? sorted[0] : sorted[0] + ' 至 ' + sorted.at(-1);
    updates.add('实验数据新增或修订 ' + sorted.length + ' 个完整日（' + range + '）');
  }
  return [...updates];
}

function getStandupContext(now = new Date()) {
  const cutoff = now.toISOString();
  const date = new Date(now.getTime() + 8 * 3600000).toISOString().slice(0,10);
  const history=databaseRecords('reportHistory').filter(r=>r.mode==='standup'&&Date.parse(r.observedThroughAt)<=now.getTime());
  const lastMeeting=history.filter(r=>r.usedForBriefing===true).sort((a,b)=>Date.parse(b.observedThroughAt)-Date.parse(a.observedThroughAt))[0];
  const since=lastMeeting?.observedThroughAt||null;
  const pendingStart=since?date:history.filter(r=>r.standupWorkflow===2).reduce((first,r)=>r.start<first?r.start:first,date);
  const start=since?Date.parse(since):Date.parse(pendingStart+'T00:00:00+08:00')-1;
  const sharedRows=rows.filter(row=>row.visibility!=='private');
  const byId=new Map(sharedRows.map(row=>[row.id,row]));
  const canReadReminders=canUseWorkAssistant();
  const items=canReadReminders?(typeof workInboxItems==='function'?workInboxItems(now.getTime()):assistantCurrent(now.getTime())):[];
  const entries=canReadReminders?homeInboxEntries(items,rows,date):[];
  const carried=new Set(Array.isArray(lastMeeting?.followupKeys)?lastMeeting.followupKeys:[]),followupKeys=[];
  for(const item of items){
    const row=byId.get(item.demandId);
    if(!carried.has(item.key)||!row||row.archived||item.status!=='open'||item.bucket==='handled'||!item.focusDate)continue;
    const entry=entries.find(e=>e.item===item);
    if(entry)entry.focused=true;else entries.push({item,row,focused:true});
  }
  const selected=new Set(homeStandupDemandIds(entries));
  const focused=new Map();
  for(const {item,row,focused:isFocus} of entries){
    if(!isFocus||!row||!byId.has(row.id))continue;
    const source=[item.title,item.segment?'第 '+item.segment+' 段':'',item.sid?'SID '+[item.controlSid,item.sid].filter(Boolean).join(' / '):'',item.placement].filter(Boolean).join(' · ');
    const lines=[carried.has(item.key)&&item.focusDate!==date?'上次待办 · '+source:source];
    if(item.key)followupKeys.push(item.key);
    for(const followup of item.followups||[]){
      const at=Date.parse(followup.at);
      if(followup.note&&at>start&&at<=now.getTime())lines.push(assistantTime(followup.at)+'　'+followup.note);
    }
    if(item.reviewAt)lines.push('复查 '+assistantTime(item.reviewAt));
    if(!focused.has(row.id))focused.set(row.id,[]);
    focused.get(row.id).push([...new Set(lines)].join('；'));
  }
  const changes = new Map();
  const reminders = new Map();
  for (const item of canReadReminders?databaseRecords('assistantItems'):[]) {
    if (item.demandId == null || item.kind==='rollout') continue;
    if (!reminders.has(item.demandId)) reminders.set(item.demandId, []);
    reminders.get(item.demandId).push(item);
  }
  for (const row of sharedRows) {
    const updates = standupChanges(row, reminders.get(row.id) || [], start, now.getTime(), date);
    if(typeof standupReferences==='function'&&standupReferences(row,{date,cutoff,since,pendingStart}).length)selected.add(row.id);
    if (updates.length) {
      changes.set(row.id, updates);
      selected.add(row.id);
    }
  }
  if (!since && !selected.size && !entries.some(e=>e.focused)) {
    for (const row of sharedRows) {
      if (!row.archived && !['已结束', '暂停'].includes(row.state)) selected.add(row.id);
    }
  }
  const demands = [...selected].map(id => byId.get(id)).filter(Boolean);
  return {date, since, pendingStart, cutoff, demands, changes, focused, followupKeys};
}

async function saveStandupSnapshot(context, markdown) {
  const {date, since, cutoff} = context;
  if(!crypto.subtle)throw Error('保存日会历史需要安全连接，请使用 HTTPS 或本机端口转发。');
  const digest = await crypto.subtle.digest('SHA-256', await new Blob([JSON.stringify(['standup', date, since, cutoff, markdown])]).arrayBuffer());
  const id = 's-' + Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2,'0')).join('');
  const record = {id, mode:'standup', standupWorkflow:2, start:date, end:date, scope:'全部', observedThroughAt:cutoff,
    sinceAt:since, followupKeys:context.followupKeys||[], demandIds:context.demands.map(row=>row.id), markdown, savedAt:new Date().toISOString()};
  await persistReportSnapshot(record);
  return record;
}

document.addEventListener('click', event => {
  if (!event.target.closest('[data-standup-history]')) return;
  if (dialog.open) dialog.close();
  viewingReportHistory = true;
  historyReader.mode = 'standup';
  historyReader.id = '';
  const button = document.querySelector('[data-nav="工作报告"]');
  if (button) button.click();
});

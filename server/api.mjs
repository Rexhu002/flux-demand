import {editionReferences,referencedEditions} from './project-editions.mjs';
import {splitSidChange,hydrateSidDaily,sidPageStatements} from './sid-storage.mjs';
import '../dist/followup.js';
import '../dist/home-series.js';
import '../dist/project-docs.js';
import {experimentConfigWrites} from './experiment-sources.mjs';
import {privateAccessPlan,privacyStatements,projectVisibleRecords,visibilityPrincipal} from './visibility.mjs';
import {restoreBackup} from './restore.mjs';
import {memoryFollowGuard,memoryWeekGuard} from './project-memory.mjs';
import {workspaceAuditStatements,auditWriteGuard,auditRequestKey} from './audit.mjs';
// The same SQL and HTTP contract are used by D1 and local SQLite.
const collections=['demands','revenue','tools','reportHistory','boardViews','assistantItems','feedback'];
export const workspaceBodyLimit=8*1024*1024;
export const workspaceRecordLimit=900000;
function reply(data,status=200){
  return Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}
function invalid(message,status=400){throw Object.assign(new Error(message),{status});}
// An inherited start is a snapshot of the preceding segment, not an arbitrary backdate.
function validateInheritedStarts(row){
  let previous;
  const day=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
  const shift=(d,n)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10);
  for(const stage of [...(row.segmentHistory||[]),row]){
    if(stage?.expStartMode==='inherit'){
      const cut=stage.sidStart||stage.start,prior=previous?.sidStart||previous?.start;
      if(!previous||previous.deleted||!day(cut)||cut!==previous.closed||stage.launchDate||prior&&prior>cut||
        !day(stage.expStart)||![prior,previous.launchDate,previous.expStart,previous.expEnd].every(d=>!d||day(d))||
        typeof previous.switchReason!=='string'||!previous.switchReason.trim())invalid('沿用统计起点需要有效的上一段、切换日和调整原因');
      const carried=previous.expStartMode==='inherit';
      const first=[previous.expStart,!carried&&prior&&shift(prior,1),previous.launchDate&&shift(previous.launchDate,1)].filter(Boolean).sort().at(-1);
      const through=[shift(cut,-1),previous.expEnd].filter(Boolean).sort()[0];
      const skipped=carried?[...new Set([...previous.priorSwitchDays,prior])]:[];
      if(!first||first>through||stage.expStart!==first||stage.carryThrough!==through||
        JSON.stringify(stage.priorSwitchDays)!==JSON.stringify(skipped))invalid('沿用的统计起点或切换日期与上一段不一致');
    }
    previous=stage;
  }
}
function validatePlacements(values){
  if(values===undefined)return;
  if(!Array.isArray(values)||values.some(v=>typeof v!=='string'||!v.trim()||v!==v.trim()||v.length>120)||new Set(values).size!==values.length)invalid('流量版位须为不重复的名称列表');
}
function validateDailyPlacements(samples){
  if(samples==null)return;
  if(!Array.isArray(samples))invalid('实验日报格式无效');
  const seen=new Set();
  for(const sample of samples){
    if(sample?.placement==null||sample.placement==='')continue;
    const place=sample.placement;
    if(typeof place!=='string'||!place.trim()||place!==place.trim()||place.length>120)invalid('实验日报的版位名称无效');
    const key=JSON.stringify([sample.experimentId,sample.metric,sample.unit||'',sample.date,place]);
    if(seen.has(key))invalid('同一实验、指标、单位、日期和版位的日报只能有一条');
    seen.add(key);
  }
}
export function validateArms(arms,draft=false){
  if(arms===undefined)return;
  if(!Array.isArray(arms))invalid('实验分组配置格式无效');
  if(draft&&!arms.length)return;
  let share=0;
  const roles=new Set(),ids=new Set();
  for(const arm of arms){
    if(!arm||!['control','treatment'].includes(arm.role)||
      [['name',80],['sid',240],['strategy',500]].some(([key,max])=>typeof arm[key]!=='string'||(!draft||key==='name')&&!arm[key].trim()||arm[key].length>max))
      invalid('实验组与对照组须提供组名、SID 和策略描述');
    if(arm.share!=null){
      if(!Number.isFinite(arm.share)||arm.share<0||arm.share>100)invalid('分组计划流量占比无效');
      share+=arm.share;
    }
    roles.add(arm.role);
    if(draft&&!arm.sid.trim())continue;
    for(const raw of arm.sid.split(/[,，、]/)){
      const id=raw.trim();
      if(!id||ids.has(id))invalid('分组 SID 为空或重复');
      ids.add(id);
    }
  }
  if(share>100.000001)invalid('各组计划流量占比之和不能超过 100%');
  if(roles.size!==2)invalid('至少需要一个对照组和一个实验组');
}
function validateMetricGroups(groups,arms){
  if(groups==null)return;
  if(!Array.isArray(groups))invalid('实验分组格式无效');
  for(const group of groups){
    if(!group || typeof group.name!=='string'||!group.name.trim()||typeof group.custom!=='boolean'||
      (group.share!==undefined&&(!Number.isFinite(group.share)||group.share<0||group.share>100))||!Array.isArray(group.days))invalid('实验分组字段无效');
    for(const field of ['sid','controlSid','change','screenshot','note'])if(typeof group[field]!=='string')invalid('实验分组说明无效');
    for(const [key,max] of [['placement',120],['hypothesis',500]])if(group[key]!=null && (typeof group[key]!=='string'||group[key].length>max))invalid('实验版位或验证点无效');
    if(group.noteChanges!==undefined){
      if(!Array.isArray(group.noteChanges))invalid('分组复盘备注记录无效');
      let last=-Infinity;
      for(const change of group.noteChanges){
        const at=Date.parse(change?.at);
        if(typeof change?.at!=='string'||!Number.isFinite(at)||at<last||typeof change.note!=='string'||change.note.length>1500)invalid('分组复盘备注记录无效');
        last=at;
      }
      if(group.noteChanges.length&&group.noteChanges.at(-1).note!==group.note)invalid('最新复盘备注与记录不一致');
    }
    if(group.controlStrategy!=null&&(typeof group.controlStrategy!=='string'||group.controlStrategy.length>500))invalid('对照组策略无效');
    if(arms && (!arms.some(a=>a.role==='control'&&a.sid===group.controlSid&&a.strategy===group.controlStrategy)||
      !arms.some(a=>a.role==='treatment'&&a.sid===group.sid&&a.strategy===group.change)))invalid('报告分组与本段配置不一致');
    if(group.controlShare!=null&&(!Number.isFinite(group.controlShare)||group.controlShare<0||group.controlShare+(group.share??0)>100.000001))invalid('实验计划分流比例无效');
    const seen=new Set();
    for(const d of group.days){
      if(d?.traffic!=null&&(!Array.isArray(d.traffic)||d.traffic.length!==2||d.traffic.some(v=>!Number.isSafeInteger(v)||v<0)))invalid('分组实际入组量无效');
      if(!d||typeof d.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(d.date)||!Number.isFinite(Date.parse(d.date))||
        new Date(d.date).toISOString().slice(0,10)!==d.date||seen.has(d.date)||!Number.isFinite(Date.parse(d.updatedAt))||
        !Array.isArray(d.values)||d.values.length!==(group.custom?12:8)||d.values.some(v=>!Number.isFinite(v)||v<0))invalid('实验分组日报无效');
      if(d.confirmedAt!=null&&(typeof d.confirmedAt!=='string'||!Number.isFinite(Date.parse(d.confirmedAt))||
        Date.parse(d.confirmedAt)<Date.parse(d.date+'T00:00:00+08:00')+86400000||Date.parse(d.confirmedAt)>Date.now()))invalid('完整日确认时间无效');
      seen.add(d.date);
    }
  }
}
function futureObservations(row,today){
  const found=[];
  for(const [i,stage] of [...(row?.segmentHistory||[]),row].entries()){
    if(!stage)continue;
    const collect=(samples,source)=>{
      for(const sample of samples||[])if(sample?.date>today)found.push(JSON.stringify([i,source,sample]));
    };
    if(stage.collected>today)found.push(JSON.stringify([i,'collected',stage.collected]));
    collect(stage.dailyMeasurements,'daily');
    for(const daily of stage.sidDaily||[])collect([daily],['sid',daily.sid,daily.placement]);
    for(const group of stage.metricGroups||[])collect(group.days,[group.controlSid,group.sid,group.name]);
  }
  return found;
}
async function validateObservationDates(db,company,changes){
  const today=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
  for(const {c,k,v} of changes){
    if(c!=='demands'||!v)continue;
    const upcoming=futureObservations(v,today);
    if(!upcoming.length)continue;
    const query=company?"SELECT payload FROM company_records WHERE company_id=? AND collection='demands' AND record_id=?":
      "SELECT payload FROM workspace_records WHERE collection='demands' AND record_id=?";
    const {results}=await db.prepare(query).bind(...(company?[company,k]:[k])).all();
    const old=results.length?JSON.parse(results[0].payload):null;
    await hydrateSidDaily(db,company,[old]);
    const previous=futureObservations(old,today);
    // An old future-dated record may be retained or removed during unrelated edits.
    const remaining=new Map();
    for(const sample of previous)remaining.set(sample,(remaining.get(sample)||0)+1);
    for(const sample of upcoming){
      if(!remaining.get(sample))invalid('实验实绩统计日不能晚于北京时间今天。');
      remaining.set(sample,remaining.get(sample)-1);
    }
  }
}
// Merge fields omitted by older clients and retain acknowledged follow-ups during regular edits.
async function keepAssistantHistory(db,company,changes){
  const edited=new Map(changes.filter(c=>c.c==='assistantItems'&&c.v).map(c=>[c.k,c.v]));
  if(!edited.size)return;
  const table=company?'company_records':'workspace_records';
  const sql='SELECT record_id,payload FROM '+table+' WHERE '+(company?'company_id=? AND ':'')+
    "collection='assistantItems' AND record_id IN (SELECT value FROM json_each(?))";
  const {results}=await db.prepare(sql).bind(...(company?[company]:[]),JSON.stringify([...edited.keys()])).all();
  for(const {record_id,payload} of results){
    const old=JSON.parse(payload),next=edited.get(record_id);
    if(old.kind==='rollout'&&(next.kind!=='rollout'||['history','snapshots'].some(k=>(old[k]||[]).some((h,i)=>JSON.stringify(h)!==JSON.stringify(next[k]?.[i])))))invalid('放量决定必须保留，请刷新后追加',409);
    if(next.reviewAt===undefined&&old.reviewAt!==undefined)next.reviewAt=old.reviewAt;
    if(!old.followups?.length)continue;
    if(next.followups===undefined)next.followups=old.followups;
    else if(old.followups.some((previous,i)=>{
      const entry=next.followups[i];
      return !entry||entry.at!==previous.at||entry.note!==previous.note||entry.reviewAt!==previous.reviewAt;
    }))invalid('已保存的跟进记录必须保留，请刷新后追加',409);
  }
}
function assistantIdentity(row){
  if(row.kind==='ruleSettings'||row.id==='assistant-rule-settings'){
    const fields=['id','kind','agenda','metrics','quality','threshold','off','overdueDays','streak','cpa','placement'];
    const switches=['queue','late','collect','paused','devStart','devEnd','sid','launch','observe','observeEnd','zero','change','pair','partition','basis'];
    const days=(value,max)=>value===undefined||Number.isInteger(value)&&value>=1&&value<=max;
    if(row.off!==undefined&&(!Array.isArray(row.off)||row.off.length>switches.length||row.off.some(key=>!switches.includes(key)))||
      !days(row.overdueDays,365)||!days(row.streak,30)||row.cpa!=null&&!(Number.isFinite(row.cpa)&&row.cpa>=0.01&&row.cpa<=10000)||
      row.placement!==undefined&&(typeof row.placement!=='string'||row.placement.length>120))invalid('助理规则触发条件无效');
    if(row.id!=='assistant-rule-settings'||row.kind!=='ruleSettings'||Object.keys(row).some(k=>!fields.includes(k))||
      !['agenda','metrics','quality'].every(key=>typeof row[key]==='boolean')||
      !(row.threshold===null||Number.isFinite(row.threshold)&&row.threshold>=0.01&&row.threshold<=10000))invalid('助理规则设置无效');
    return row.id;
  }
  const validTime=value=>typeof value==='string'&&value.length<=40&&Number.isFinite(Date.parse(value));
  if(row.kind==='rollout'){
    const day=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
    const g=row.guard;
    const metrics=['cpa','valid_cpa','ctr','cvr','deep','cost'];
    const guard=v=>v&&metrics.includes(v.metric)&&['up','down'].includes(v.direction)&&Number.isFinite(v.threshold)&&v.threshold>0&&v.threshold<=10000&&Number.isInteger(v.days)&&v.days>=1&&v.days<=14&&(v.minDeep==null||Number.isInteger(v.minDeep)&&v.minDeep>=0&&v.minDeep<=1000000);
    // No group-day field establishes deduplicated valid leads. A valid-CPA
    // review can record intent and risk, never computed amounts or clearance.
    const pending=v=>v.status==='证据不足'||v.status==='零消耗';
    const check=v=>v&&guard(v.guard)&&day(v.through)&&v.run===row.segment&&Array.isArray(v.missing)&&v.missing.every(s=>typeof s==='string')&&
      (v.guard.metric!=='valid_cpa'||v.effectivePending===true&&pending(v))&&
      Array.isArray(v.pairs)&&v.pairs.every(p=>p&&Array.isArray(p.observations)&&p.observations.length===v.guard.days&&p.observations.every(o=>o&&day(o.date)&&
        (v.guard.metric!=='valid_cpa'||pending(p)&&o.control===null&&o.treatment===null&&o.change===null)&&
        ['control','treatment','change','spend','deep'].every(k=>o[k]===null||Number.isFinite(o[k]))));
    if(!Number.isSafeInteger(row.demandId)||row.demandId<1||!Number.isSafeInteger(row.segment)||row.segment<1||
      row.id!=='rollout-'+row.demandId+'-'+row.segment||!validTime(row.createdAt)||!validTime(row.updatedAt)||!validTime(row.configuredAt)||
      row.date!==''&&!day(row.date)||row.target!==null&&!(Number.isFinite(row.target)&&row.target>0&&row.target<=100)||!guard(g)||
      !Array.isArray(row.history)||row.history.some(h=>!h||!validTime(h.at)||!['按计划放量','延后复查','调整方案'].includes(h.outcome)||
        typeof h.note!=='string'||h.note.length>800||h.review!==''&&!day(h.review)||!Array.isArray(h.signals)||!check(h.check)||
        h.check.effectivePending===true&&h.outcome==='按计划放量'&&!h.note.trim()&&!h.review)||
      row.snapshots!==undefined&&(!Array.isArray(row.snapshots)||row.snapshots.some(s=>!s||!validTime(s.at)||!check(s.check))))invalid('放量计划、护栏或复查记录无效');
    return row.id;
  }
  if(typeof row.id!=='string'||!/^[a-z0-9-]{1,80}$/i.test(row.id)||!['date','days','rule'].includes(row.kind)||
    !['open','done','ignored'].includes(row.status)||!validTime(row.createdAt)||!validTime(row.updatedAt))invalid('助理提醒编号、类型、状态或时间无效');
  if([['title',200],['owner',row.kind==='rule'?Infinity:256],['sid',240],['controlSid',240],['placement',120],['ruleKey',4000],['reason',2000]]
    .some(([key,limit])=>typeof row[key]!=='string'||row[key].length>limit)||!row.title.trim())invalid('助理提醒标题或说明无效');
  if(row.demandId!==null&&(!Number.isSafeInteger(row.demandId)||row.demandId<1)||
    !Number.isSafeInteger(row.segment)||row.segment<0||!Number.isSafeInteger(row.minDays)||row.minDays<0||row.minDays>365||
    row.snoozeUntil!==''&&!validTime(row.snoozeUntil)||row.dueAt!==''&&!validTime(row.dueAt))invalid('助理提醒关联项、观测天数或提醒时间无效');
  if(row.kind==='date'&&!row.dueAt||row.kind==='days'&&(!row.demandId||!row.segment||!row.sid||!row.controlSid||!row.minDays)||
    row.kind==='rule'&&!row.ruleKey)invalid('助理提醒缺少日期、实验分组或规则编号');
  const instant=value=>validTime(value)&&/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/i.test(value);
  if(row.reviewAt!==undefined&&row.reviewAt!==''&&!instant(row.reviewAt))invalid('复查时间无效');
  if(row.focusDate!==undefined&&row.focusDate!==''&&
    !(typeof row.focusDate==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(row.focusDate)&&Number.isFinite(Date.parse(row.focusDate))&&new Date(row.focusDate).toISOString().startsWith(row.focusDate)))invalid('跟进日期无效');
  if(row.followups!==undefined&&(!Array.isArray(row.followups)||row.followups.some(entry=>
    !entry||!instant(entry.at)||typeof entry.note!=='string'||!entry.note.trim()||entry.note.length>2000||
    (entry.reviewAt!==''&&!instant(entry.reviewAt)))))invalid('跟进记录需要有效的时间、内容和复查安排');
  return row.id;
}
function identity(collection,row){
  if(!row || typeof row!=='object' || Array.isArray(row)) invalid('记录格式错误');
  if(collection==='feedback'){
    const text=(s,max)=>typeof s==='string'&&s.length<=max;
    const day=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
    const instant=s=>text(s,32)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s;
    const statuses=['待跟进','跟进中','已处理'];
    if(row.sourceMemory!==undefined){
      const record=row.sourceMemory;
      if(!row.demandId||!record||!text(record.id,80)||!/^[a-zA-Z0-9_-]+$/.test(record.id)||
        !Number.isSafeInteger(record.version)||record.version<1||Object.keys(record).length!==2)invalid('请核对关联的项目记忆');
    }
    if(row.sourceDoc!==undefined){
      const doc=row.sourceDoc;
      if(!row.demandId||!doc||!text(doc.id,64)||!/^[a-zA-Z0-9_-]+$/.test(doc.id)||
        !Number.isSafeInteger(doc.version)||doc.version<1||Object.keys(doc).length!==2)invalid('请核对跟进关联的项目文档');
    }
    if(row.sourceDocMark!==undefined&&(!row.sourceDoc||!text(row.sourceDocMark,24)||
       !/^[a-z0-9]{1,7}-[a-z0-9]{1,7}-[a-z0-9]{1,7}$/.test(row.sourceDocMark)))invalid('请核对跟进关联的文档条目');
    if(!text(row.id,80)||!/^[a-zA-Z0-9-]+$/.test(row.id)||!text(row.text,2000)||!row.text.trim()||
      !day(row.meetingDate)||!text(row.meeting,120)||!text(row.owner,256)||(row.dueDate!==''&&!day(row.dueDate))||
      (row.demandId!==null&&(!Number.isSafeInteger(row.demandId)||row.demandId<1))||!statuses.includes(row.status)||
      !instant(row.createdAt)||!instant(row.updatedAt)||row.updatedAt<row.createdAt||!Array.isArray(row.updates)||
      row.updates.some(u=>!u||!instant(u.at)||!statuses.includes(u.status)||!text(u.note,2400)||!u.note.trim()))
      invalid('请检查会议反馈的内容、日期、状态和跟进记录');
    return row.id;
  }
  if(collection==='assistantItems')return assistantIdentity(row);
  if(collection==='reportHistory'||collection==='boardViews'){
    if(typeof row.id!=='string'||!/^[a-zA-Z0-9-]{1,80}$/.test(row.id)||!Number.isFinite(Date.parse(row.savedAt)))invalid('保存记录的编号或时间无效');
    const day=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
    if(collection==='reportHistory'){
      if(row.usedForBriefing!==undefined&&typeof row.usedForBriefing!=='boolean')invalid('汇报标记无效');
      if(row.demandIds!==undefined&&(!Array.isArray(row.demandIds)||row.demandIds.some(id=>!Number.isSafeInteger(id)||id<1)))invalid('报告关联需求无效');
      if(!['day','week','standup'].includes(row.mode)||!day(row.start)||!day(row.end)||row.end<row.start||!['全部','实验中','已结束'].includes(row.scope)||typeof row.markdown!=='string'||!row.markdown.trim())invalid('历史报告内容或周期无效');
      if(row.weekDecisions!==undefined&&(row.mode!=='week'||!Array.isArray(row.weekDecisions)||row.weekDecisions.some(n=>!n||!row.demandIds?.includes(n.id)||typeof n.judgment!=='string'||n.judgment.length>2000||typeof n.nextStep!=='string'||n.nextStep.length>2000)))invalid('周报判断格式无效');
      if(row.mode==='standup'){
        if(row.followupKeys!==undefined&&(!Array.isArray(row.followupKeys)||row.followupKeys.some(k=>typeof k!=='string')))invalid('日会跟进项格式无效');
        const instant=value=>typeof value==='string'&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;
        if(row.start!==row.end||row.scope!=='全部'||!instant(row.observedThroughAt)||
          new Date(Date.parse(row.observedThroughAt)+8*3600000).toISOString().slice(0,10)!==row.start||
          (row.sinceAt!==null&&(!instant(row.sinceAt)||Date.parse(row.sinceAt)>Date.parse(row.observedThroughAt)))||
          row.comparison!==undefined||row.through!==undefined)invalid('日会记录的截止时间或周期无效');
      }else if(row.comparison!==undefined||row.through!==undefined){
        const c=row.comparison,kinds=row.mode==='day'?['previous','weekAgo','custom']:['previous','fourWeeks','custom'];
        if(!day(row.through)||row.through<row.start||row.through>row.end||!c||!kinds.includes(c.kind)||
           !day(c.start)||!day(c.end)||c.end>=row.start||Date.parse(c.end)-Date.parse(c.start)!==Date.parse(row.through)-Date.parse(row.start))
          invalid('历史报告对比周期无效');
      }
    }else{
      if(row.source!==undefined&&!['monitorSample','hiveDemo','workspace'].includes(row.source))invalid('看板数据来源无效');
      const q=row.query,dataset=q?.dataset===undefined?'revenue':q.dataset;
      const isHive=typeof dataset==='string'&&/^hive-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(dataset);
      if(!isHive&&!['revenue','demands','experiments'].includes(dataset))invalid('未知的看板数据集');
      const dims=isHive?['date',...Array.from({length:10},(_,i)=>dataset+'_d'+i)]:{revenue:['date','adType','scene','tag'],demands:['date','state','priority','category','demand'],experiments:['date','demand','stage','pair','placement','experimentState']}[dataset];
      const metrics=isHive?Array.from({length:12},(_,i)=>dataset+'_m'+i):{revenue:['revenue','impressions','clicks','ecpm','ctr','acp'],demands:['demandCount'],experiments:['controlCost','treatmentCost','completeDays','samples','demandCount','spendDiff','cpaDiff']}[dataset];
      if(isHive&&q){
        for(const [keys,list,prefix] of [[[...(Array.isArray(q.dimensions)?q.dimensions:[]),...(Array.isArray(q.filters)?q.filters:[])],dims,'df_'],[Array.isArray(q.metrics)?q.metrics:[],metrics,'mf_']]){
          for(const key of keys)if(typeof key==='string'&&key.startsWith(dataset+'_'+prefix)&&/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(key.slice(dataset.length+1+prefix.length)))list.push(key);
        }
      }
      if(row.hiveBasis!==undefined){
        const b=row.hiveBasis;
        if(!isHive||!b||!Number.isSafeInteger(b.revision)||b.revision<0||
          ![b.table,b.date].every(v=>typeof v==='string'&&v.length<=160)||!['compact','iso'].includes(b.format)||
          !Array.isArray(b.metrics)||b.metrics.length>12||b.metrics.some(m=>!m||!metrics.includes(m.id)||!q.metrics?.includes(m.id)||
            !['avg','min','max','sum'].includes(m.agg)||typeof m.unit!=='string'||m.unit.length>16))invalid('看板统计口径无效');
      }
      if(row.fieldLabels!==undefined&&(!row.fieldLabels||typeof row.fieldLabels!=='object'||Array.isArray(row.fieldLabels)||
        Object.entries(row.fieldLabels).some(([key,label])=>!dims.includes(key)&&!metrics.includes(key)||typeof label!=='string'||label.length>180)))invalid('看板字段显示名无效');
      const filterValue=v=>typeof v==='string'?v.length<=2000:Array.isArray(v)&&v.length<=200&&v.every(i=>typeof i==='string'&&i.length<=2000);
      if(q?.criteria!==undefined&&(!q.criteria||typeof q.criteria!=='object'||Array.isArray(q.criteria)||
        Object.entries(q.criteria).some(([k,v])=>!dims.slice(1).includes(k)||!filterValue(v))))invalid('看板数据集筛选无效');
      const list=(v,allowed)=>Array.isArray(v)&&v.every(k=>allowed.includes(k))&&v.length===new Set(v).size;
      if(typeof row.name!=='string'||!row.name.trim()||row.name.length>60||!q||Object.keys(q).some(k=>!['dataset','criteria','dimensions','metrics','filters','rankMetric','days','end','adType','scene','tag','display','sort','limit','legend','grid','grain','shareBase','previous','yoy','share','others','running','average','labels','seriesStyle','metricAgg','metricCalc'].includes(k))||!list(q.dimensions,dims)||!q.dimensions.length||
        !list(q.metrics,metrics)||!q.metrics.length||!q.metrics.includes(q.rankMetric)||!list(q.filters,dims.slice(1))||
        !['auto','line','area','bar','horizontal','table','combo','pivot','heat'].includes(q.display)||!['default','desc','asc'].includes(q.sort)||
        (q.shareBase!==undefined&&!['all','visible'].includes(q.shareBase))||(q.grain!==undefined&&!['day','week','month','quarter','year'].includes(q.grain))||
        ['previous','yoy','share','others','running','average','labels'].some(k=>q[k]!==undefined&&typeof q[k]!=='boolean')||
        (q.metricCalc!==undefined&&(!q.metricCalc||typeof q.metricCalc!=='object'||Array.isArray(q.metricCalc)||Object.entries(q.metricCalc).some(([m,op])=>!q.metrics.includes(m)||!['previous','yoy'].includes(op))))||
        (q.metricAgg!==undefined&&(!q.metricAgg||typeof q.metricAgg!=='object'||Array.isArray(q.metricAgg)||Object.entries(q.metricAgg).some(([m,op])=>!q.metrics.includes(m)||!['sum','avg','min','max','count'].includes(op))))||
        (q.seriesStyle!==undefined&&(!q.seriesStyle||typeof q.seriesStyle!=='object'||Array.isArray(q.seriesStyle)||Object.entries(q.seriesStyle).some(([m,v])=>!q.metrics.includes(m)||!v||!['line','bar'].includes(v.type)||!['left','right'].includes(v.axis))))||!['0','3','5','10'].includes(q.limit)||
        !Number.isSafeInteger(Number(q.days))||Number(q.days)<1||Number(q.days)>36600||!(q.end===''||day(q.end))||
        !['adType','scene','tag'].every(k=>filterValue(q[k]))||typeof q.legend!=='boolean'||typeof q.grid!=='boolean')invalid('看板配置无效');
    }
    return row.id;
  }
  if(collection==='demands'){
    if(row.ganttExperimentPlan!==undefined){
      const p=row.ganttExperimentPlan;
      const day=v=>v===''||typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
      if(!p||!Number.isSafeInteger(p.segment)||p.segment<1||!day(p.start)||!day(p.end)||p.start&&p.end&&p.start>p.end)
        invalid('实验计划排期无效');
    }
    for(const key of ['productDesignStart','productDesignEnd','technicalDesignStart','technicalDesignEnd','scheduleQueueDate','demandEnd','pauseDate']){
      const date=row[key];
      if(date!=null&&date!==''&&(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date))invalid('需求排期日期无效');
    }
    for(const [start,end] of [['productDesignStart','productDesignEnd'],['technicalDesignStart','technicalDesignEnd']]){
      if(row[start]&&row[end]&&row[end]<row[start])invalid('需求排期结束日期不能早于开始日期');
    }
    if(row.owners!=null&&(!Array.isArray(row.owners)||
       row.owners.some(name=>typeof name!=='string'||!name.trim()||name!==name.trim())||
       new Set(row.owners).size!==row.owners.length||row.owners.length>0&&row.owner!==row.owners.join('、')))invalid('需求负责人名单无效');
    if(row.visibility!==undefined&&!['workspace','private'].includes(row.visibility))invalid('无效的可见范围');
    if(row.analysisMetric!=null&&!['','cost','imp','click','deep','ctr','cvr','cpa'].includes(row.analysisMetric))invalid('请选择有效的实验主指标');
    if(row.projectDocs!==undefined){
      try{globalThis.ProjectDocs.validate(row.projectDocs);}catch(error){invalid(error.message);}
    }
    if(row.demandSummary!=null&&(typeof row.demandSummary!=='string'||row.demandSummary.length>4000))invalid('需求概述最多 4000 字');
    if(row.prdUrl!=null && row.prdUrl!==''){
      if(typeof row.prdUrl!=='string'||row.prdUrl.length>2048)invalid('PRD 文档链接无效');
      let url;
      try{url=new URL(row.prdUrl);}catch{invalid('PRD 文档链接无效');}
      if(!url||!['https:','http:'].includes(url.protocol)||url.username||url.password)invalid('PRD 文档链接无效');
    }
    if(!Number.isSafeInteger(row.id)||row.id<1 || !['title','owner','state','cat','priority','updated','created'].every(k=>typeof row[k]==='string') ||
       !Array.isArray(row.logs)||row.logs.some(l=>!l||typeof l.text!=='string'||!Number.isFinite(Date.parse(l.at)))||
       !Number.isFinite(Date.parse(row.updated))||!Number.isFinite(Date.parse(row.created))||
       !['流量策略','竞价变现','广告体验','数据度量'].includes(row.cat)||
       !['P0 紧急','P1 高','P2 中','P3 低'].includes(row.priority)||
       !['产品方案设计','技术/设计方案产出','待排期','开发中','实验中','已结束','暂停'].includes(row.state)) invalid('需求字段无效');
    for(const field of ['engineers','segmentHistory','dailyMeasurements','didWindows'])
      if(row[field]!=null && !Array.isArray(row[field]))invalid('实验或研发字段无效');
    if(row.reportReferences!==undefined){
      const refs=row.reportReferences;
      const short=(v,n)=>typeof v==='string'&&v.length<=n;
      const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
      const optionalText=(v,n)=>v===undefined||short(v,n);
      const strings=(v,n)=>Array.isArray(v)&&v.every(x=>short(x,n));
      const windowDates=w=>w&&['start','intervention','end'].every(k=>date(w[k]))&&w.start<=w.intervention&&w.intervention<=w.end;
      const validContext=c=>!c||typeof c==='object'&&windowDates(c.window)&&strings(c.window.placements,120)&&
        strings(c.excluded,10)&&short(c.primaryMetric,120)&&short(c.unit,120)&&optionalText(c.preferred,200)&&optionalText(c.preferredControl,200);
      // A project overview can include all pairs on a single placement.
      // A focused DID citation still uses its original per-group format.
      const invalidRef=r=>r?.basis!==undefined&&(r.basis!=='overview'||!r.period||r.method==='did'&&(!r.windowSpec||r.places?.length<1))||
        r?.flowReview!==undefined&&(r.flowReview!==1||r.basis!=='overview'||r.method!=='ordinary')||
        r?.overviewVersion!==undefined&&!short(r.overviewVersion,200)||
        r?.metricOrder!==undefined&&(!Array.isArray(r.metricOrder)||r.metricOrder.length!==7||new Set(r.metricOrder).size!==7||
          !r.metricOrder.every(k=>['cost','imp','click','deep','ctr','cvr','cpa'].includes(k)))||
        r?.analysisMetric!==undefined&&!['cost','imp','click','deep','ctr','cvr','cpa'].includes(r.analysisMetric)||r?.didFacts!==undefined&&!short(r.didFacts,60000)||r?.windowSpec!==undefined&&!windowDates(r.windowSpec)||r?.groupKeys!==undefined&&!strings(r.groupKeys,2000)||!r||r.state!==undefined&&!['open','waiting','done'].includes(r.state)||
        r.observation!==undefined&&!short(r.observation,2000)||!short(r.id,100)||!r.id||!date(r.date)||!Number.isFinite(Date.parse(r.at))||
        !Number.isSafeInteger(r.segment)||r.segment<1||!['workspace','external'].includes(r.source)||!['did','ordinary'].includes(r.method)||
        r.checks!==undefined&&(!Array.isArray(r.checks)||r.checks.some(c=>!c||!optionalText(c.reference,2000)||!optionalText(c.pair,2000)||!optionalText(c.version,200)||!validContext(c.did)||!short(c.place,120)||!short(c.value,300)||c.before!==undefined&&c.before!==''&&!date(c.before)))||
        r.period!=null&&(!date(r.period.start)||!date(r.period.through)||r.period.through<r.period.start||
          r.period.reason!==undefined&&(!r.period.excluded?.length||!['数据延迟','数据错误','流量调整','策略变更','故障恢复','活动影响'].includes(r.period.reason))||
          r.period.adjustedAt!==undefined&&(r.period.range!=='filter'||!short(r.period.adjustedAt,24)||!Number.isFinite(Date.parse(r.period.adjustedAt))||new Date(r.period.adjustedAt).toISOString()!==r.period.adjustedAt)||
          (r.period.range==='filter'||r.period.excluded!==undefined)&&
          (r.period.range!=='filter'||!Array.isArray(r.period.excluded)||r.period.excluded.length>366||
            new Set(r.period.excluded).size!==r.period.excluded.length||r.period.excluded.some(d=>!date(d)||d<r.period.start||d>r.period.through)))||
        !Array.isArray(r.places)||r.places.some(p=>!short(p,120))||!Array.isArray(r.lines)||r.lines.some(l=>!short(l,15000))||
        typeof r.week!=='boolean'||typeof r.meeting!=='boolean'||!short(r.action,500)||!short(r.owner,200)||!short(r.result,500)||!short(r.review,10)||r.action&&(!r.owner||!date(r.review));
      if(!Array.isArray(refs)||new Set(refs.map(r=>r?.id)).size!==refs.length||refs.some(r=>invalidRef(r)||
        r.notes!==undefined&&(!Array.isArray(r.notes)||r.notes.some(n=>!n||!short(n.text,500)||!Number.isFinite(Date.parse(n.at))))||
        r.previous!==undefined&&(!Array.isArray(r.previous)||r.previous.some(v=>invalidRef(v)||v.id!==r.id||v.previous!==undefined||v.notes!==undefined))))
        invalid('实验引用或跟进记录无效');
    }
    if(row.externalEnd!=null&&row.externalEnd!==''&&(!/^\d{4}-\d{2}-\d{2}$/.test(row.externalEnd)||!Number.isFinite(Date.parse(row.externalEnd))||new Date(row.externalEnd).toISOString().slice(0,10)!==row.externalEnd))invalid('外部取数截止日无效');
    if(row.weeklyNotes!==undefined){
      if(!row.weeklyNotes||typeof row.weeklyNotes!=='object'||Array.isArray(row.weeklyNotes))invalid('需求周报格式无效');
      const validLinks=links=>links===undefined||Array.isArray(links)&&links.length<=12&&
        links.every(p=>p&&Object.keys(p).length===3&&globalThis.FlowMemory.validId(p.id)&&Number.isSafeInteger(p.version)&&
          p.version>0&&['decision','action'].includes(p.kind))&&new Set(links.map(p=>p.id+'/'+p.version)).size===links.length;
      const validNote=n=>n&&validLinks(n.analysisLinks)&&['judgment','nextStep'].every(k=>typeof n[k]==='string'&&n[k].length<=2000)&&
        typeof n.pinned==='boolean'&&typeof n.hidden==='boolean'&&(!Object.hasOwn(n,'updatedAt')||typeof n.updatedAt==='string'&&Number.isFinite(Date.parse(n.updatedAt)));
      for(const [week,n] of Object.entries(row.weeklyNotes)){
        if(!/^\d{4}-\d{2}-\d{2}$/.test(week)||!Number.isFinite(Date.parse(week))||new Date(week).toISOString().slice(0,10)!==week||
          new Date(week).getUTCDay()!==1||!validNote(n)||
          n.previous!==undefined&&(!Array.isArray(n.previous)||n.previous.some(v=>!validNote(v)||v.previous!==undefined)))invalid('需求周报的周起始日或内容无效');
      }
    }
    if(row.dailyProgress!=null){
      if(!Array.isArray(row.dailyProgress))invalid('需求日报格式无效');
      const dates=new Set();
      for(const n of row.dailyProgress){
        if(!n||typeof n.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(n.date)||!Number.isFinite(Date.parse(n.date))||
           new Date(n.date).toISOString().slice(0,10)!==n.date||dates.has(n.date)||
           ['progress','plan','design','decision'].some(k=>typeof n[k]!=='string'||n[k].length>2000))invalid('需求日报字段或日期无效');
        dates.add(n.date);
      }
    }
    validateArms(row.experimentArmDraft,true);
    validateInheritedStarts(row);
    for(const segment of [row,...(row.segmentHistory||[])]){
      validatePlacements(segment?.placements);validatePlacements(segment?.trackingPlacements);
      validateDailyPlacements(segment?.dailyMeasurements);
      if(segment?.mergeTrackingPlacements!==undefined&&(typeof segment.mergeTrackingPlacements!=='boolean'||
         segment.mergeTrackingPlacements&&(segment.trackingPlacements??segment.placements??[]).length<2))invalid('自动追踪版位合并配置无效');
      for(const w of segment.didWindows||[])validatePlacements(w?.placements);
      const records=segment?.manualObservations??[];
      if(!Array.isArray(records))invalid('自定义对照记录格式无效');
      const ids=new Set();
      for(const r of records){
        if(!r||typeof r.id!=='string'||!/^[a-f0-9-]{36}$/i.test(r.id)||ids.has(r.id)||typeof r.name!=='string'||!r.name.trim()||r.name.length>80||
           typeof r.savedAt!=='string'||!Number.isFinite(Date.parse(r.savedAt)))invalid('自定义对照编号或名称无效');
        ids.add(r.id);
        const validList=v=>Array.isArray(v)&&v.every(id=>typeof id==='string'&&id===id.trim()&&id.length>0&&id.length<=240&&!/[,，、]/.test(id));
        if(!validList(r.controlSids))invalid('对照 SID 无效');
        let groups=r.treatmentGroups;
        if(groups===undefined){
          if(!validList(r.treatmentSids))invalid('实验 SID 无效');
          groups=r.treatmentSids.length?[{name:'实验组',sids:r.treatmentSids}]:[];
        }else if(r.treatmentSids!==undefined)invalid('实验组口径重复');
        if(!Array.isArray(groups)||!!r.controlSids.length!==!!groups.length)invalid('实验组与对照组配置不完整');
        const used=new Set(r.controlSids),names=new Set();let merged=0;
        for(const g of groups){
          if(!g||typeof g.name!=='string'||!g.name.trim()||g.name.length>80||names.has(g.name.trim())||!validList(g.sids)||!g.sids.length||
             g.merge!==undefined&&typeof g.merge!=='boolean')invalid('实验组名称或 SID 无效');
          names.add(g.name.trim());if(g.merge)merged++;
          for(const sid of g.sids){if(used.has(sid))invalid('SID 不可重复归组');used.add(sid);}
        }
        if(used.size<r.controlSids.length+groups.reduce((n,g)=>n+g.sids.length,0)||merged===1)invalid('分组 SID 重复或合并组不足');
        validatePlacements(r.placements);
        if(r.mergePlacements!==undefined&&typeof r.mergePlacements!=='boolean'||r.mergePlacements&&(!groups.length||(r.placements||[]).length<2))invalid('合并版位配置无效');
      }
      for(const w of [...records,...(segment?.manualWindow!=null?[segment.manualWindow]:[])]){
        const day=d=>typeof d==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
        if(![w.baseStart,w.baseEnd,w.abStart,w.abEnd].every(day)||w.baseStart>w.baseEnd||w.baseEnd>=w.abStart||w.abStart>w.abEnd)
          invalid('自定义对照的两段日期无效或重叠');
        const number=segment===row?(row.segmentHistory||[]).length+1:segment.number;
        if(number>1&&w.baseStart<(segment.sidStart||segment.start||''))invalid('自定义对照不能跨越旧 SID 分段');
      }
      if(segment?.sidDaily!=null){
        if(!Array.isArray(segment.sidDaily))invalid('SID 日明细格式无效');
        const seen=new Set();
        for(const d of segment.sidDaily){
          if(!d||typeof d.sid!=='string'||!d.sid.trim()||d.sid.length>240||typeof d.placement!=='string'||
             typeof d.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(d.date)||!Number.isFinite(Date.parse(d.date))||new Date(d.date).toISOString().slice(0,10)!==d.date||
             !Number.isFinite(Date.parse(d.updatedAt))||['impressions','clicks','spend','deep'].some(k=>!Number.isFinite(d[k])||d[k]<0)||
             d.assignmentUnit!==undefined&&(d.assigned==null||!['user','device','request'].includes(d.assignmentUnit))||
             d.assigned!=null&&(!Number.isSafeInteger(d.assigned)||d.assigned<0))invalid('SID 日明细字段无效');
          const key=JSON.stringify([d.date,d.placement,d.sid]);
          if(seen.has(key))invalid('SID 日明细重复');
          seen.add(key);
        }
      }
      validateArms(segment?.experimentArms);
      validateMetricGroups(segment?.metricGroups,segment?.experimentArms);
    }
    return String(row.id);
  }
  if(collection==='tools'){
    let url;
    try {url=new URL(row.url);}catch{invalid('工具链接无效');}
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password||typeof row.id!=='string'||!row.id||typeof row.name!=='string')invalid('工具链接无效');
    return row.id;
  }
  if(typeof row.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(row.date)||!Number.isFinite(Date.parse(row.date))||
     new Date(row.date).toISOString().slice(0,10)!==row.date||typeof row.scene!=='string'||!row.scene.trim()||
     !Number.isFinite(row.revenue)||row.revenue<0||!Number.isSafeInteger(row.impressions)||row.impressions<0) invalid('经营日报字段无效');
  const count=v=>Number.isSafeInteger(v)&&v>=0;
  if(row.adType1!=null&&(typeof row.adType1!=='string'||!row.adType1.trim()))invalid('广告类型无效');
  if(row.workstreamId!=null&&row.workstreamId!==''&&(typeof row.workstreamId!=='string'||!row.workstreamId.trim()||row.workstreamId!==row.workstreamId.trim()||row.workstreamId.length>200))invalid('收入业务线 ID 无效');
  if(row.traffic!=null && !['requests','recall','effectiveClicks'].every(k=>count(row.traffic[k])))invalid('流量诊断计数无效');
  if(row.customers!=null){
    if(!Array.isArray(row.customers))invalid('客户标签明细无效');
    const tags=new Set();
    for(const c of row.customers){
      if(!c||typeof c.tag!=='string'||!c.tag.trim()||tags.has(c.tag)||!Number.isFinite(c.revenue)||c.revenue<0||!count(c.clicks))invalid('客户标签重复或金额、点击无效');
      if((c.activePoi!=null||c.poiScope!=null)&&(!count(c.activePoi)||c.poiScope!=='daily-tag-all-placements'))invalid('在投 POI 须使用无卡位约束的每日去重口径');
      if(c.entities!=null){
        if(!Array.isArray(c.entities)||!['customer','poi'].includes(c.entityType))invalid('对象明细粒度无效');
        const ids=new Set();
        for(const obj of c.entities){
          if(!obj||typeof obj.id!=='string'||!obj.id.trim()||ids.has(obj.id)||!count(obj.clicks)||!Number.isFinite(obj.revenue)||obj.revenue<0)invalid('对象编号重复或点击、收入无效');
          ids.add(obj.id);
        }
      }
      tags.add(c.tag);
    }
  }
  const dimensions=[row.date,row.scene];
  if(row.adType1||row.workstreamId)dimensions.push(row.adType1||'',row.workstreamId||'');
  return JSON.stringify(dimensions);
}
function homeDemand(row,compactFacts=false){
  function compact(stage){
    const {sidDaily,homeSidSeries,dailyRevisions,manualObservations,dailyProgress,desc,metricGroups,...fields}=stage;
    if(metricGroups)fields.metricGroups=metricGroups.map(({revisions,noteChanges,screenshot,...group})=>group);
    return fields;
  }
  const summary=compact(row);
  delete summary.weeklyNotes;
  delete summary.projectDocs;
  if(row.reportReferences)summary.reportReferences=row.reportReferences.filter(r=>r.action).map(({id,owner,segment,review,action,result,state})=>({id,owner,segment,review,action,result,state}));
  if(!row.archived && row.sidDaily?.length && (row.experimentArms?.length || row.metricGroups?.length)){
    const packed=compactFacts&&FlowHomeSeries.pack(row.sidDaily);
    if(packed)summary.homeSidSeries=packed;else summary.sidDaily=row.sidDaily;
  }
  if(row.segmentHistory)summary.segmentHistory=row.segmentHistory.map(compact);
  return summary;
}
async function getWorkspace(db,company,actor,{view='',reportId,access,series=false}={}){
  const home=view==='home'||view==='home-series',index=view==='report-index'||view==='reporting';
  const scope=company||'default',principal=visibilityPrincipal(actor);
  // A single report check uses the same visibility rules as a full workspace read.
  const chinaNow=Date.now()+8*3600000;
  const chinaDay=offset=>new Date(chinaNow+offset*86400000).toISOString().slice(0,10);
  // Only memoize named read-only projections after member/role checks. Encode
  // the same effective privileges and full roster projection used in this response.
  const memo=principal&&['home-series','work','reporting'].includes(view)&&series
    ?db.readMemo?.(JSON.stringify(['workspace',scope,principal,view,chinaDay(0),
       !!actor.owner,!!actor.managementRole,actor.workAssistant!==false,access])):null;
  const respond=json=>new Response(json,{headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
  if(memo?.value)return respond(memo.value);
  const homeFilter=` AND (r.collection IN ('demands','assistantItems') OR (r.collection='revenue' AND json_extract(r.payload,'$.date') BETWEEN ? AND ?))`;
  const personalFocus=`LEFT JOIN assistant_focus f ON r.collection='assistantItems' AND f.company_id=? AND f.item_id=r.record_id AND f.principal=?`;
  const payload=`CASE r.collection WHEN 'assistantItems' THEN CASE WHEN f.focus_date IS NULL THEN json_remove(r.payload,'$.focusDate')
    ELSE json_set(r.payload,'$.focusDate',f.focus_date) END ${index?`WHEN 'reportHistory' THEN CASE
      WHEN (json_extract(r.payload,'$.mode')='week' AND json_extract(r.payload,'$.usedForBriefing')=1)
        OR EXISTS(SELECT 1 FROM demand_visibility WHERE company_id=? AND is_private=1 AND principal<>?) THEN r.payload
      ELSE json_remove(r.payload,'$.markdown') END`:''} ${home?`WHEN 'demands' THEN ${db.readMemo?'r.payload':"json_remove(r.payload,'$.dailyRevisions','$.manualObservations','$.dailyProgress','$.weeklyNotes','$.desc')"}
    WHEN 'revenue' THEN json_remove(r.payload,'$.customers')`:''} ELSE r.payload END AS payload`;
  const reportOnly=['report','report-index'].includes(view);
  const selection=home?homeFilter:view==='work'?" AND r.collection<>'reportHistory'":reportOnly?` AND ((r.collection='reportHistory'${reportId?' AND r.record_id=?':''}) OR (r.collection='demands' AND r.record_id IN
    (SELECT CAST(demand_id AS TEXT) FROM demand_visibility WHERE company_id=? AND is_private=1)))`:'';
  const selectionArgs=home?[chinaDay(-14),chinaDay(-1)]:reportOnly?[...(reportId?[reportId]:[]),scope]:[];
  const query=company?`SELECT c.revision,r.collection,${payload},r.record_version FROM company_profiles c
    LEFT JOIN company_records r ON r.company_id=c.id${selection} ${personalFocus} WHERE c.id=? ORDER BY r.collection,r.record_id`:
    `SELECT COALESCE(h.revision,0) revision,r.collection,${payload},r.record_version FROM (SELECT 1 AS id) s
    LEFT JOIN workspace_head h ON s.id=h.id LEFT JOIN workspace_records r ON 1=1${selection} ${personalFocus} ORDER BY r.collection,r.record_id`;
  const {results}=await db.prepare(`SELECT * FROM (${query}) UNION ALL SELECT NULL,'__visibility',
    json_object('id',demand_id,'who',principal,'priv',is_private,'titles',json(titles)),NULL FROM demand_visibility WHERE company_id=?`)
    .bind(...(index?[scope,principal]:[]),...selectionArgs,scope,principal,...(company?[company]:[]),scope).all();
  if(!results.length||results[0].revision===null)invalid('公司空间不存在',404);
  const snapshot=projectVisibleRecords(results,collections,actor);
  if(view==='report'){
    const record=snapshot.records.reportHistory[0];
    if(!record)invalid('未找到可见的报告版本',404);
    return reply({record,revision:results[0].revision});
  }
  if(index){
    // Visibility also checks AD references and old standup headings in the original body.
    // Compact only after permission checks. A weekly draft needs just its prior decisions.
    snapshot.records.reportHistory=snapshot.records.reportHistory.map(row=>{
      const {markdown,...metadata}=row;
      if(row.mode==='week'&&row.usedForBriefing&&!Array.isArray(row.weekDecisions))metadata.briefingLines=markdown.split('\n')
        .filter(line=>line.startsWith('#')||line.startsWith('本周判断与下一步　'))
        .map(line=>line.startsWith('#')?(/^### AD-\d+ /.exec(line)?.[0]||'#'):line).join('\n');
      return metadata;
    });
    if(view==='report-index')return reply({reports:snapshot.records.reportHistory});
  }
  if(access)Object.assign(snapshot.access,access);
  if(!reportOnly)await hydrateSidDaily(db,company,snapshot.records.demands,{home});
  if(series&&['work','reporting'].includes(view)&&FlowHomeSeries.compactWorkspace(snapshot.records.demands))
    snapshot.seriesFormat=1;
  if(home){
    snapshot.records.demands=snapshot.records.demands.map(row=>homeDemand(row,view==='home-series'));
    snapshot.records.revenue=snapshot.records.revenue.map(({customers,...row})=>row);
  }
  const data={schemaVersion:1,revision:results[0].revision,...snapshot,...(home?{projection:'home'}:['work','reporting'].includes(view)?{projection:view}:{})};
  if(!memo)return reply(data);
  const json=JSON.stringify(data);
  memo.put(json);
  return respond(json);
}
async function markReportVersion(db,company,actor,mark){
  if(!mark||typeof mark.id!=='string'||!/^[a-zA-Z0-9-]{1,80}$/.test(mark.id)||typeof mark.used!=='boolean')invalid('报告版本或标记无效');
  const snapshot=await (await getWorkspace(db,company,actor,{view:'report',reportId:mark.id})).json();
  const table=company?'company_records':'workspace_records';
  const scope=company?'company_id=? AND ':'';
  const head=company?'(SELECT revision FROM company_profiles WHERE id=?)':'COALESCE((SELECT revision FROM workspace_head WHERE id=1),0)';
  const grant=actor?.entitlement;
  const authorized=grant?` AND EXISTS(SELECT 1 FROM company_access_configs WHERE company_id=? AND revision=?)
    AND (? IS NULL OR (julianday('now')-2440587.5)*86400000<?)`:'';
  const [updated]=await db.batch([db.prepare(`UPDATE ${table} SET payload=json_patch(payload,?)
    WHERE ${scope}collection='reportHistory' AND record_id=? AND ${head}=?${authorized}`).bind(
      JSON.stringify({usedForBriefing:mark.used||null}),...(company?[company]:[]),mark.id,...(company?[company]:[]),snapshot.revision,
      ...(grant?[company||'default',grant.revision,grant.expiresAt,grant.expiresAt]:[]))]);
  if(!updated.meta.changes)invalid('数据或权限已更新，请刷新后重试',409);
  return reply({id:mark.id,used:mark.used});
}
async function appendReportSnapshot(db,company,record){
  const id=identity('reportHistory',record);
  if(record.mode!=='standup'&&!record.comparison)invalid('新增快照缺少对比周期');
  const payload=JSON.stringify(record);
  if(new TextEncoder().encode(payload).length>workspaceRecordLimit)invalid('单条记录超过 900 KB',413);
  const insert=company?
    db.prepare(`INSERT INTO company_records(company_id,collection,record_id,payload)
      SELECT id,'reportHistory',?,? FROM company_profiles WHERE id=?
      ON CONFLICT(company_id,collection,record_id) DO NOTHING`).bind(id,payload,company):
    db.prepare("INSERT INTO workspace_records(collection,record_id,payload) VALUES('reportHistory',?,?) ON CONFLICT(collection,record_id) DO NOTHING").bind(id,payload);
  const [result]=await db.batch([insert]);
  if(result.meta.changes===1)return reply({added:true,record},201);

  const existing=company?
    db.prepare("SELECT payload FROM company_records WHERE company_id=? AND collection='reportHistory' AND record_id=?").bind(company,id):
    db.prepare("SELECT payload FROM workspace_records WHERE collection='reportHistory' AND record_id=?").bind(id);
  const {results}=await existing.all();
  if(!results.length)invalid('公司空间不存在',404);
  const saved=JSON.parse(results[0].payload);
  if(['mode','start','end','through','scope','markdown','sinceAt','observedThroughAt'].some(key=>saved[key]!==record[key])||
      JSON.stringify(saved.weekDecisions)!==JSON.stringify(record.weekDecisions)||
      ['kind','start','end'].some(key=>saved.comparison?.[key]!==record.comparison?.[key]))invalid('历史版本编号冲突，原始版本已保留',409);
  return reply({added:false,record:saved});
}
async function appendDemandFollowup(request,db,company,actor,edit){
  if(!Number.isSafeInteger(edit?.id)||edit.id<1||typeof edit.ref!=='string'||!edit.ref||edit.ref.length>100)invalid('跟进编号无效');
  const k=String(edit.id),table=company?'company_records':'workspace_records';
  const query=db.prepare(`SELECT payload,record_version FROM ${table} WHERE ${company?'company_id=? AND ':''}
    collection='demands' AND record_id=? AND coalesce(json_extract(payload,'$.visibility'),'workspace')<>'private'
    AND NOT EXISTS(SELECT 1 FROM demand_visibility WHERE company_id=? AND demand_id=? AND is_private=1)`)
    .bind(...(company?[company]:[]),k,company||'default',edit.id);
  const headers=new Headers({'Content-Type':'application/json'});
  for(let attempt=0;attempt<4;attempt++){
    const {results:[record]}=await query.all();
    if(!record)invalid('需求已不可用',404);
    const row=JSON.parse(record.payload);
    await hydrateSidDaily(db,company,[row]);
    const next=FlowFollowup.append(row,edit);
    if(row===next)return reply({saved:true});
    // Use the usual permission, policy, audit and CAS path. Retry only a concurrent edit.
    try{
      const patch={revision:0,demandVersion:record.record_version,changes:[{c:'demands',k,v:next}]};
      const response=await commitWorkspace(new Request(request.url,{method:'POST',headers,body:JSON.stringify(patch)}),db,company,actor);
      if(response.ok)return reply({saved:true});
      if(response.status!==409||!(await response.clone().json()).error.startsWith('其他页面已更新'))return response;
    }catch(error){
      if(error.status!==409||!error.message.startsWith('该需求已被更新'))throw error;
    }
  }
  invalid('该需求正在更新，请再次保存跟进',409);
}
async function commitWorkspace(request,db,company,actor,attempt=0){
  if(!request.headers.get('content-type')?.startsWith('application/json'))return reply({error:'需要 JSON 请求'},415);
  if(request.headers.get('sec-fetch-site')==='cross-site')return reply({error:'只能从工作台提交修改'},403);
  const raw=await request.text();
  if(new TextEncoder().encode(raw).length>workspaceBodyLimit)invalid('单次写入上限为 8 MiB',413);
  let patch;
  try{patch=JSON.parse(raw);}catch{invalid('无效的 JSON');}
  if(actor?.demandPolicy)actor={...actor,operation:patch?.restore?'restore':actor.operation||'edit',policyDeadline:actor.policyDeadline||Date.now()+10000,policyFields:new Set()};
  if(actor?.workAssistant===false&&[patch?.changes,patch?.restore?.changes].some(changes=>Array.isArray(changes)&&changes.some(item=>item?.c==='assistantItems')))invalid('仅超级管理员可操作工作助理',403);
  if(patch&&Object.hasOwn(patch,'restore')){
    if(Object.keys(patch).length!==1)invalid('请单独提交备份恢复');
    return reply(await restoreBackup(db,company,patch.restore,identity,collections,actor,validateObservationDates));
  }
  if(patch&&Object.hasOwn(patch,'appendFollowup')){
    if(Object.keys(patch).length!==1)invalid('请单独提交跟进');
    return appendDemandFollowup(request,db,company,actor,patch.appendFollowup);
  }
  if(patch&&Object.hasOwn(patch,'markReport')){
    if(Object.keys(patch).length!==1)invalid('请单独提交汇报标记');
    return await markReportVersion(db,company,actor,patch.markReport);
  }
  if(patch&&Object.hasOwn(patch,'appendReport')){
    if(Object.keys(patch).length!==1)invalid('请单独提交报告快照');
    return appendReportSnapshot(db,company,patch.appendReport);
  }
  if(!patch||!Number.isSafeInteger(patch.revision)||patch.revision<0||!Array.isArray(patch.changes)||!patch.changes.length)invalid('缺少版本或变更记录');
  const version=patch.demandVersion;
  const scoped=version!==undefined,change=patch.changes[0];
  if(patch.feedbackReview!==undefined){
    const review=patch.feedbackReview;
    if(!actor?.managementRole)invalid('当前账号不能核对手记',403);
    if(patch.origin||patch.changes.length!==1||change?.c!=='feedback'||!change.v?.sourceMemory||
      change.v.status!=='已处理'||!review||Object.keys(review).length!==2||
      !Number.isSafeInteger(review.version)||review.version<=change.v.sourceMemory.version||
      !['resolved','supported','refuted'].includes(review.state))invalid('请单独核对跟进与手记版本');
  }
  if(scoped&&(typeof version!=='string'||version.length>80||patch.changes.length!==1||change?.c!=='demands'||!change.v||patch.origin))invalid('单需求保存需要有效的需求版本');
  const requestId=request.headers.get('Idempotency-Key')??patch.requestId;
  const replay=await auditRequestKey(db,company,actor,requestId,raw);
  const prior=await replay?.lookup();
  if(prior!=null)return reply({revision:prior,...(scoped?{demandVersion:"r"+prior}:{})});
  if(patch.assignmentRevision!==undefined&&patch.assignmentRevision!==actor?.assignmentEntitlement?.revision)
    invalid('成员名册已变化，请刷新后重新选择',409);
  const token=crypto.randomUUID(), seen=new Set();
  // Recheck the authorization version and expiry in the transaction that commits a member's edit.
  const entitlement=actor?.assignmentEntitlement||actor?.entitlement;
  let accessClause=entitlement?` AND COALESCE((SELECT revision FROM company_access_configs WHERE company_id=?),0)=?
    AND (? IS NULL OR (julianday('now')-2440587.5)*86400000<=?)`:'';
  const accessArgs=entitlement?[company||'default',entitlement.revision,entitlement.expiresAt,entitlement.expiresAt]:[];
  // Server-derived predicates only. Validate the selected source and the
  // active shared project in the same transaction as its new PRD edition.
  const authoring=actor?.workspaceAuthoring;
  if(authoring){
    accessClause+=authoring.sql;
    accessArgs.push(...authoring.args);
  }
  const decision=actor?.agentDecision;
  if(decision){
    accessClause+=decision.sql;
    accessArgs.push(...decision.args);
  }
  const target=company?'company_records':'workspace_records';
  const scopeWhere=company?'company_id=? AND ':'';
  const scopeArgs=company?[company]:[];
  let expectedRevision=patch.revision;
  if(scoped){
    const head=company?'(SELECT revision FROM company_profiles WHERE id=?)':'COALESCE((SELECT revision FROM workspace_head WHERE id=1),0)';
    const {results:[current]}=await db.prepare('SELECT '+head+" revision,json_extract(payload,'$.rank') rank,json_extract(payload,'$.archived') archived FROM "+target+
      ' WHERE '+scopeWhere+"collection='demands' AND record_id=? AND record_version=? AND NOT EXISTS (SELECT 1 FROM demand_visibility WHERE company_id=? AND demand_id=CAST(? AS INTEGER) AND is_private=1 AND principal<>?)")
      .bind(...scopeArgs,...scopeArgs,change.k,version,company||'default',change.k,visibilityPrincipal(actor)).all();
    if(!current||current.revision<patch.revision)invalid('该需求已被更新，当前草稿已保留，请核对最新版本',409);
    if((current.rank??null)!==(change.v.rank??null)||Boolean(current.archived)!==Boolean(change.v.archived))invalid('排序或归档需按工作区版本保存',409);
    expectedRevision=current.revision;
  }
  const writeVersion='r'+(expectedRevision+1);
  // Group small rows into bounded JSON parameters to stay within D1 limits.
  let chunk=[],bytes=0;
  function flush(){
    if(!chunk.length)return;
    // Backup imports may add historical snapshots. A duplicate key aborts the
    // whole import transaction, including any changes to unrelated collections.
    const snapshots=chunk.filter(change=>change.c==='reportHistory');
    if(snapshots.length){
      const input=JSON.stringify(snapshots);
      const insert=company?
        db.prepare(`INSERT INTO company_records(company_id,collection,record_id,payload)
          SELECT ?,'reportHistory',json_extract(value,'$.k'),json_extract(value,'$.v') FROM json_each(?)
          WHERE EXISTS(SELECT 1 FROM company_profiles WHERE id=? AND token=?)`).bind(company,input,company,token):
        db.prepare(`INSERT INTO workspace_records(collection,record_id,payload)
          SELECT 'reportHistory',json_extract(value,'$.k'),json_extract(value,'$.v') FROM json_each(?)
          WHERE EXISTS(SELECT 1 FROM workspace_head WHERE id=1 AND token=?)`).bind(input,token);
      batch.push(insert);
    }
    const importedRevenue=patch.origin==='backup'?chunk.filter(change=>change.c==='revenue'):[];
    if(importedRevenue.length){
      // Like a staged restore, keep identical rows and let the unique constraint roll back a conflicting backup.
      batch.push(db.prepare(`INSERT INTO ${target}(${company?'company_id,':''}collection,record_id,payload,record_version)
        SELECT ${company?'?,':''}'revenue',json_extract(item.value,'$.k'),json_extract(item.value,'$.v'),?
        FROM json_each(?) item WHERE EXISTS (${guard.guardSql}) AND NOT EXISTS(SELECT 1 FROM ${target} old
          WHERE ${company?'old.company_id=? AND ':''}old.collection='revenue' AND old.record_id=json_extract(item.value,'$.k')
          AND old.payload=json_extract(item.value,'$.v'))`)
        .bind(...scopeArgs,writeVersion,JSON.stringify(importedRevenue),...guard.guardArgs,...scopeArgs));
    }
    const remaining=chunk.filter(change=>change.c!=='reportHistory'&&!(patch.origin==='backup'&&change.c==='revenue'));
    if(!remaining.length){chunk=[];bytes=0;return;}
    // A personal selection accompanies the shared reminder in the same CAS transaction.
    const edits=[];
    for(const {c,k,v} of remaining){
      if(c!=='assistantItems'||v&&!Object.hasOwn(v,'focusDate'))continue;
      edits.push([k,v?v.focusDate:null]);
      if(v)delete v.focusDate;
    }
    if(edits.length){
      const focusChanges=JSON.stringify(edits),scope=company||'default',principal=visibilityPrincipal(actor);
      batch.push(db.prepare(`DELETE FROM assistant_focus WHERE company_id=? AND item_id IN (
        SELECT json_extract(value,'$[0]') FROM json_each(?) WHERE json_type(value,'$[1]')='null' OR (json_extract(value,'$[1]')='' AND principal=?))
        AND EXISTS (${guard.guardSql})`).bind(scope,focusChanges,principal,...guard.guardArgs));
      batch.push(db.prepare(`INSERT INTO assistant_focus(company_id,item_id,principal,focus_date)
        SELECT ?,json_extract(value,'$[0]'),?,json_extract(value,'$[1]') FROM json_each(?)
        WHERE json_extract(value,'$[1]')<>'' AND EXISTS (${guard.guardSql})
        ON CONFLICT(company_id,item_id,principal) DO UPDATE SET focus_date=excluded.focus_date`).bind(scope,principal,focusChanges,...guard.guardArgs));
    }
    const input=JSON.stringify(remaining);
    if(company){
      batch.push(db.prepare(`DELETE FROM company_records WHERE company_id=? AND (collection,record_id) IN
        (SELECT json_extract(value,'$.c'),json_extract(value,'$.k') FROM json_each(?) WHERE json_type(value,'$.v')='null')
        AND EXISTS(SELECT 1 FROM company_profiles WHERE id=? AND token=?)`).bind(company,input,company,token));
      batch.push(db.prepare(`INSERT INTO company_records(company_id,collection,record_id,payload,record_version)
        SELECT ?,json_extract(value,'$.c'),json_extract(value,'$.k'),json_extract(value,'$.v'),? FROM json_each(?)
        WHERE json_type(value,'$.v')='object' AND EXISTS(SELECT 1 FROM company_profiles WHERE id=? AND token=?)
        ON CONFLICT(company_id,collection,record_id) DO UPDATE SET payload=excluded.payload,record_version=excluded.record_version`).bind(company,writeVersion,input,company,token));
      chunk=[];bytes=0;return;
    }
    batch.push(db.prepare(`DELETE FROM workspace_records WHERE (collection,record_id) IN
      (SELECT json_extract(value,'$.c'),json_extract(value,'$.k') FROM json_each(?) WHERE json_type(value,'$.v')='null')
      AND EXISTS(SELECT 1 FROM workspace_head WHERE id=1 AND token=?)`).bind(input,token));
    batch.push(db.prepare(`INSERT INTO workspace_records(collection,record_id,payload,record_version)
      SELECT json_extract(value,'$.c'),json_extract(value,'$.k'),json_extract(value,'$.v'),? FROM json_each(?)
      WHERE json_type(value,'$.v')='object' AND EXISTS(SELECT 1 FROM workspace_head WHERE id=1 AND token=?)
      ON CONFLICT(collection,record_id) DO UPDATE SET payload=excluded.payload,record_version=excluded.record_version`).bind(writeVersion,input,token));
    chunk=[];bytes=0;
  }
  for(const change of patch.changes){
    if(!change||!collections.includes(change.c)||typeof change.k!=='string'||!change.k||change.k.length>1024)invalid('未知记录');
    if(change.c==='reportHistory'&&change.v===null)invalid('历史报告只允许追加版本',409);
    if(change.v!==null){
      const canonical=identity(change.c,change.v);
      if(change.c==='revenue'&&change.k===JSON.stringify([change.v.date,change.v.scene]))change.k=canonical;
      if(canonical!==change.k||canonical.length>1024)invalid('记录编号不一致或过长');
    }
    if(patch.origin==='backup'&&change.c==='revenue'&&!change.v)invalid('经营备份不能删除现有收入记录');
    const key=JSON.stringify([change.c,change.k]);
    if(seen.has(key))invalid('同一记录重复提交');
    seen.add(key);
  }
  // Read old values only after verifying their revision. CAS in the batch
  // protects this read against any later concurrent modification.
  const head=company?await db.prepare('SELECT revision FROM company_profiles WHERE id=?').bind(company).all():
    await db.prepare('SELECT COALESCE((SELECT revision FROM workspace_head WHERE id=1),0) AS revision').all();
  if(!scoped&&head.results[0]?.revision!==expectedRevision){
    const committed=await replay?.lookup();
    return committed!=null?reply({revision:committed}):reply({error:'其他页面已更新数据库。本次修改未写入，请刷新后重新提交。'},409);
  }
  const guard=auditWriteGuard(company,token);
  const privacyEdits=await privateAccessPlan(db,company,patch.changes,actor);
  // Both sizes of backup import preserve historical pointers. A workspace
  // snapshot does not include the separately authorized memory journal.
  const checks=patch.origin==='backup'?[]:[memoryFollowGuard(company,patch.changes,patch.feedbackReview),
    memoryWeekGuard(company,patch.changes)].filter(Boolean);
  const linked=checks.length&&{sql:checks.map(c=>c.sql).join(''),args:checks.flatMap(c=>c.args)};
  if(linked){
    accessClause+=linked.sql;
    accessArgs.push(...linked.args);
  }
  const batch=company?[db.prepare('UPDATE company_profiles SET revision=revision+1,token=? WHERE id=? AND revision=?'+accessClause)
    .bind(token,company,expectedRevision,...accessArgs)]:[db.prepare("INSERT OR IGNORE INTO workspace_head(id,revision,token) VALUES(1,0,'')"),
    db.prepare('UPDATE workspace_head SET revision=revision+1,token=? WHERE id=1 AND revision=?'+accessClause).bind(token,expectedRevision,...accessArgs)];
  const casIndex=batch.length-1;
  await validateObservationDates(db,company,patch.changes);
  await keepAssistantHistory(db,company,patch.changes);
  batch.push(...privacyStatements(db,company,privacyEdits,guard));
  // Delete superseded rollups before inserting detail, even when the import spans SQL chunks.
  const revenueDeletes=patch.changes.filter(change=>change.c==='revenue'&&change.v===null);
  const ordered=revenueDeletes.length?[...revenueDeletes,...patch.changes.filter(change=>change.c!=='revenue'||change.v!==null)]:patch.changes;
  // Validation, policy, audit and experiment configuration work on full
  // observations. Split only at the persistence boundary, inside the same CAS.
  const stored=[],pages=[];
  for(const incoming of ordered){
    const part=await splitSidChange(incoming),change=part.change;
    const size=new TextEncoder().encode(JSON.stringify(change)).length;
    if(size>workspaceRecordLimit)invalid('单条记录超过 900 KB',413);
    if(bytes+size>workspaceRecordLimit)flush();
    stored.push(change);pages.push(...part.pages);
    chunk.push(change);bytes+=size+1;
  }
  flush();
  batch.push(...sidPageStatements(db,company,stored,pages,guard));
  if(patch.origin!=='backup'&&actor?.historyPolicy?.documents!==false)
    batch.push(...referencedEditions(db,company||'default',actor,[...editionReferences(patch.changes),...(authoring?.refs||[])],guard));
  // A quote is actionable only if the exact revision is retained by this
  // transaction. A replay, policy rejection or failed CAS leaves no side row.
  if(authoring?.quote){
    const {projectId,id,version,dataVersion,proof,selection}=authoring.quote;
    batch.push(db.prepare(`INSERT INTO workspace_prd_quotes(company,demand,document,revision,data_version,proof,selection)
      SELECT company,demand,document,revision,?,?,? FROM project_editions
      WHERE company=? AND demand=? AND document=? AND revision=? AND EXISTS (${guard.guardSql})`)
      .bind(dataVersion,proof,JSON.stringify(selection),company||'default',String(projectId),id,version,...guard.guardArgs));
  }
  batch.push(...await workspaceAuditStatements(db,company,patch.changes,actor,decision?.id||requestId||token,guard,patch.origin==='backup'));
  const demandEvents=patch.changes.filter(c=>c.c==='demands').map(c=>({id:Number(c.k),action:c.v?'save':'delete'}));
  if(demandEvents.length)batch.push(db.prepare(`INSERT INTO demand_change_feed(company_id,revision,operation,items)
    SELECT ?,?,?,? WHERE EXISTS (${guard.guardSql})`).bind(company||'default',expectedRevision+1,actor?.operation||'edit',JSON.stringify(demandEvents),...guard.guardArgs));
  if(demandEvents.length&&(await db.prepare('SELECT source FROM experiment_sources WHERE company=?').bind(company||'default').all()).results.length){
    for(const {c,k,v} of patch.changes)if(c==='demands')batch.push(...experimentConfigWrites(db,company||'default',k,v,'EXISTS ('+guard.guardSql+')',guard.guardArgs));
  }
  if(decision)batch.push(decision.receipt(writeVersion,guard));
  if(replay)batch.push(replay.receipt(expectedRevision+1,guard));
  let result;
  try{result=await db.batch(batch);}
  catch(error){
    if(String(error?.message).includes('pinned edition conflict'))invalid('不能覆盖已固定的版本，请基于最新正文另存新版本。',409);
    if(String(error?.message).includes('revenue scope overlap'))invalid('同日同场景的汇总和拆分明细有重叠。请核对后用完整日期、场景分区替换。',409);
    if(String(error?.message).includes('UNIQUE constraint failed')&&patch.changes.some(change=>change.c==='reportHistory'))
      invalid('历史版本已存在，原始版本已保留',409);
    if(String(error?.message).includes('UNIQUE constraint failed')&&patch.origin==='backup')
      invalid('经营备份与已有收入明细冲突，整批未导入。',409);
    throw error;
  }
  if(result[casIndex].meta.changes!==1){
    const concurrencyReplay=await replay?.lookup();
    if(linked&&concurrencyReplay==null){
      const {results}=await db.prepare('SELECT 1 WHERE 1'+linked.sql).bind(...linked.args).all();
      if(!results.length)return reply({error:'关联手记已变化或不可用。请先核对当前项目的最新手记。',code:'MEMORY_SOURCE_CHANGED'},409);
    }
    if(scoped&&concurrencyReplay==null&&attempt<2){
      return commitWorkspace(new Request(request.url,{method:'POST',headers:request.headers,body:raw}),db,company,actor,attempt+1);
    }
    return concurrencyReplay!=null?reply({revision:concurrencyReplay,...(scoped?{demandVersion:'r'+concurrencyReplay}:{})}):reply({error:'其他页面已更新数据库。本次修改未写入，请刷新后重新提交。'},409);
  }
  if(actor?.demandPolicy?.afterSave){
    const ids=patch.changes.filter(change=>change.c==='demands').map(change=>Number(change.k));
    if(ids.length)setTimeout(()=>actor.demandPolicy.afterSave(actor,expectedRevision+1,ids,[...actor.policyFields]),0);
  }
  return reply({revision:expectedRevision+1,...(scoped?{demandVersion:'r'+(expectedRevision+1)}:{})});
}
async function companyDirectory(request,db,url,template){
  if(request.method==='GET'){
    if(url.searchParams.has('md')){
      const id=url.searchParams.get('md');
      const {results}=await db.prepare('SELECT markdown FROM company_profiles WHERE id=?').bind(id).all();
      const markdown=results[0]?.markdown||(id==='default'?template:'');
      if(!markdown)invalid('找不到公司说明',404);
      return new Response(markdown,{headers:{'Content-Type':'text/markdown; charset=utf-8','Cache-Control':'no-store'}});
    }
    const {results}=await db.prepare('SELECT id,name,markdown,version FROM company_profiles ORDER BY name,id').all();
    return reply({companies:results});
  }
  if(request.method!=='POST')return reply({error:'不支持该操作'},405);
  if(request.headers.get('sec-fetch-site')==='cross-site')return reply({error:'只能从工作台提交修改'},403);
  if(!request.headers.get('content-type')?.startsWith('application/json'))invalid('需要 JSON 请求',415);
  const raw=await request.text();
  if(raw.length>130000)invalid('公司说明过长',413);
  let data;try{data=JSON.parse(raw);}catch{invalid('无效的 JSON');}
  const {id,markdown,version}=data||{};
  if(typeof id!=='string'||!(id==='default'||/^[a-f0-9-]{36}$/.test(id))||typeof markdown!=='string'||markdown.length>60000||!Number.isSafeInteger(version)||version<0)invalid('公司说明或版本无效');
  const fields=Object.create(null),lines=markdown.split('\n'),end=lines.indexOf('---',1);
  if(lines[0]!=='---'||end<1||!lines.slice(end+1).join('').trim())invalid('公司说明格式错误');
  for(const line of lines.slice(1,end)){
    const m=/^([a-z_]+):\s*(\S.*?)\s*$/.exec(line);
    if(!m||Object.hasOwn(fields,m[1]))invalid('公司说明字段无效');fields[m[1]]=m[2];
  }
  if(!fields.company||fields.company.length>100||fields.timezone!=='Asia/Shanghai'||!['cost','imp','click','deep','ctr','cvr','cpa'].includes(fields.primary_metric)||
    !Number.isFinite(Number(fields.followup_change_pct))||Number(fields.followup_change_pct)<=0||
    ['business_table','experiment_table','partition_field','sid_field'].some(k=>!fields[k]))invalid('请检查公司名称、指标及数据口径');
  const statement=version===0?db.prepare('INSERT INTO company_profiles(id,name,markdown,version) VALUES(?,?,?,1) ON CONFLICT(id) DO NOTHING').bind(id,fields.company,markdown):
    db.prepare('UPDATE company_profiles SET name=?,markdown=?,version=version+1 WHERE id=? AND version=?').bind(fields.company,markdown,id,version);
  const [saved]=await db.batch([statement]);
  if(!saved.meta.changes)invalid('公司配置已更新，请刷新后重试',409);
  return reply({id,name:fields.company,markdown,version:version+1});
}
export async function workspaceApi(request,db,template='',actor=null,readAccess=null){
  try{
    const url=new URL(request.url);
    if(url.pathname==='/api/companies')return await companyDirectory(request,db,url,template);
    const company=url.searchParams.get('company');
    if(request.method==='GET'){
      const requested=url.searchParams.get('view'),view=requested==='home'&&url.searchParams.get('series')==='1'?'home-series':requested,reportId=url.searchParams.get('id');
      if(view==='report'&&!/^[a-zA-Z0-9-]{1,80}$/.test(reportId||''))invalid('报告版本编号无效');
      return await getWorkspace(db,company==='default'?null:company,actor,{view,reportId:view==='report'?reportId:null,access:readAccess,series:url.searchParams.get('series')==='1'});
    }
    if(request.method==='POST')return await commitWorkspace(request,db,company==='default'?null:company,actor);
    return reply({error:'不支持该操作'},405);
  }catch(error){
    if(!error.status)console.error('Workspace database operation failed',error.name);
    return reply({error:error.status?error.message:'数据库暂时不可用，请稍后重试'},error.status||503);
  }
}

export {identity as workspaceRecordKey};

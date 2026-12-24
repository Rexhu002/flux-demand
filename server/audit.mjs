import {hydrateSidDaily} from './sid-storage.mjs';
import {usageDemandEditStatement} from './usage.mjs';

const auditLabels={
  'project.memory':'更新项目记忆',
  'identity.bind':'绑定公司账号','demand.create':'创建需求','demand.remove':'删除需求','demand.archive':'更新归档状态',
  'demand.status':'更新需求状态','demand.schedule':'调整研发排期','demand.priority':'调整优先级',
  'demand.edit':'更新需求','demand.restore':'从备份导入需求','experiment.group':'调整实验分组',
  'experiment.reference':'更新实验引用与跟进','experiment.result':'更新实验结论','experiment.data':'更新实验数据','revenue.import':'更新经营数据'
};
const memberAuditActions=['demand.create','demand.status','demand.schedule'];
const auditText=value=>String(value??'').slice(0,1500);
const delta=(field,label,before,after)=>({field,label,before:auditText(before),after:auditText(after)});

function auditIdentity(actor){
  const id=actor?.subject?JSON.stringify([actor.issuer||'',actor.subject]):'';
  return {id,kind:actor?.subject?(actor.kind==='service'?'service':'user'):'unknown',
    label:actor?.label||actor?.subject||'未记录身份',delegatedBy:actor?.delegatedBy||null};
}
export function auditWriteGuard(company,token){
  return company?{guardSql:'SELECT 1 FROM company_profiles WHERE id=? AND token=?',guardArgs:[company,token]}:
    {guardSql:'SELECT 1 FROM workspace_head WHERE id=1 AND token=?',guardArgs:[token]};
}
function fieldDeltas(old,row,fields){
  return fields.flatMap(([field,label])=>{
    const before=old?.[field],after=row?.[field];
    return String(before??'')===String(after??'')?[]:[delta(field,label,before,after)];
  });
}
function armLabel(row){
  return row.experimentArms?.length?row.experimentArms.map(a=>
    (a.role==='control'?'对照':'实验')+' '+a.name+' · '+a.sid+(a.share!=null?' · 计划 '+a.share+'%':'')+(a.strategy?' · '+a.strategy:'')).join('；'):row.sid||'';
}
function sampleMap(row){
  const result=new Map();
  for(const [i,stage] of [...(row?.segmentHistory||[]),row].entries()){
    if(!stage)continue;
    const add=(day,sids,series,summary)=>{
      if(!day?.date)return;
      const number=i+1,key=JSON.stringify([number,...sids,series,day.date]);
      const excluded=[stage.start,stage.sidStart,stage.launchDate,...(stage.expStartMode==='inherit'?stage.priorSwitchDays||[]:[])].filter(Boolean).includes(day.date)||day.date===stage.closed;
      result.set(key,{value:JSON.stringify(summary),date:day.date,sids,segment:number,excluded});
    };
    for(const day of stage.dailyMeasurements||[]){
      add(day,[stage.sid||''],[day.experimentId,day.metric,day.unit,day.placement||''],[day.control,day.treatment,day.source,day.confirmedAt,day.updatedAt]);
    }
    for(const day of stage.sidDaily||[])add(day,[day.sid],['sid',day.placement],[day.impressions,day.clicks,day.spend,day.deep,day.assigned,day.assignmentUnit]);
    for(const group of stage.metricGroups||[])for(const day of group.days||[]){
      add(day,[group.controlSid,group.sid],[group.placement,group.name],[day.values,day.traffic,day.confirmedAt,day.updatedAt]);
    }
  }
  return result;
}
function sampleDifference(old,row){
  const previous=sampleMap(old),next=sampleMap(row);
  let added=0,revised=0,removed=0,excluded=0;
  const dates=new Set(),sids=new Set(),segments=new Set();
  for(const key of new Set([...previous.keys(),...next.keys()])){
    const a=previous.get(key),b=next.get(key);
    if(a?.value===b?.value)continue;
    if(!a)added++;else if(!b)removed++;else revised++;
    const sample=b||a;dates.add(sample.date);segments.add(sample.segment);
    for(const sid of sample.sids)if(sid)sids.add(sid);
    if(sample.excluded)excluded++;
  }
  if(!dates.size)return null;
  const days=[...dates].sort(),changes=[delta('rows','数据条数','','新增 '+added+' · 修订 '+revised+' · 移除 '+removed)];
  if(sids.size)changes.push(delta('sids','涉及 SID','',[...sids].join('、')));
  if(excluded)changes.push(delta('excluded','上线或切换日记录','',excluded+' 条，留存但不纳入统计'));
  return {changes,dataStart:days[0],dataEnd:days.at(-1),segment:segments.size===1?[...segments][0]:null};
}
// Audit the saved scope, not the report body, task text, link or raw data.
// Previews are local to the reader and do not write audit records.
function referenceAudit(old,row){
  if(!old.reportReferences?.length&&!row.reportReferences?.length)return [];
  const before=new Map((old.reportReferences||[]).map(r=>[r.id,r]));
  const after=new Map((row.reportReferences||[]).map(r=>[r.id,r]));
  const scope=r=>{
    if(!r)return '';
    const p=r.period;
    return [r.source==='external'?'外部取数':'工作区数据',r.method==='did'?'DID':'普通分析',
      r.places.join('、'),p&&p.start+' 至 '+p.through,p?.range==='filter'&&'探索性筛选',
      p?.excluded?.length&&'排除 '+p.excluded.join('、')+'（'+(p.reason||'手动排除，未补充原因')+'）',
      r.overviewVersion&&'版本 '+r.overviewVersion].filter(Boolean).join(' · ');
  };
  const state=r=>r?[r.meeting&&'日会',r.week&&'周报',r.action&&
    (r.state==='done'||!r.state&&r.result?'跟进完成':r.state==='waiting'?'等待回复':'待跟进')].filter(Boolean).join('、'):'';
  const events=[];
  for(const id of new Set([...before.keys(),...after.keys()])){
    const a=before.get(id),b=after.get(id);
    if(b&&a&&JSON.stringify(a)===JSON.stringify(b))continue;
    const current=b||a;
    const changes=[delta('reference','引用口径',scope(a),scope(b)),delta('destination','用途',state(a),state(b)),
      delta('review','复查日期',a?.review,b?.review)].filter(d=>d.before!==d.after);
    events.push({action:'experiment.reference',segment:current.segment,changes,referenceId:id,
      dataStart:current.period?.start,dataEnd:current.period?.through});
  }
  return events;
}
function demandAudit(old,row){
  if(!row)return old?[{action:'demand.remove',changes:[]}]:[];
  const events=[];
  const add=(action,changes,extras={})=>{if(changes.length)events.push({action,changes,...extras});};
  if(!old){
    events.push({action:'demand.create',changes:[delta('title','需求标题','',row.title),delta('state','需求状态','',row.state)]});
  }else{
    for(const event of referenceAudit(old,row))events.push(event);
    add('demand.status',fieldDeltas(old,row,[['state','需求状态']]));
    add('demand.schedule',fieldDeltas(old,row,[['planStart','研发开始'],['planEnd','研发结束']]));
    if(Boolean(row.archived)!==Boolean(old.archived))add('demand.archive',[delta('archived','归档状态',old.archived?'已归档':'未归档',row.archived?'已归档':'未归档')]);
    if((row.visibility||'workspace')!==(old.visibility||'workspace'))add('demand.edit',[delta('visibility','可见范围',old.visibility==='private'?'仅自己可见':'工作区可见',row.visibility==='private'?'仅自己可见':'工作区可见')]);
    add('demand.priority',fieldDeltas(old,row,[['priority','优先级'],['rank','绝对优先级']]));
    add('demand.edit',fieldDeltas(old,row,[['title','需求标题'],['owner','负责人'],['cat','策略方向'],['engineers','相关研发'],['placements','流量版位'],['trackingPlacements','追踪版位']]));
    const segment=(row.segmentHistory?.length||0)+1, oldSegment=(old.segmentHistory?.length||0)+1;
    const groups=[];
    if(armLabel(old)!==armLabel(row))groups.push(delta('arms','分组与策略',armLabel(old),armLabel(row)));
    if(segment!==oldSegment)groups.push(delta('segment','实验段',oldSegment,segment));
    groups.push(...fieldDeltas(old,row,[['sidStart','分组生效日']]));
    if(row.expStartMode==='inherit'||old.expStartMode==='inherit'){
      const start=s=>s.expStartMode==='inherit'?'沿用上一段 · '+s.expStart:(s.expStart||'切换日次日');
      if(start(old)!==start(row))groups.push(delta('expStartMode','A/B 统计起点',start(old),start(row)));
    }
    add('experiment.group',groups,{segment,effectiveDate:row.sidStart||null,reason:auditText(segment>oldSegment?row.segmentHistory?.at(-1)?.switchReason:row.sidChangeReason!==old.sidChangeReason?row.sidChangeReason:'')});
    if(segment===oldSegment){
      const current=row.experimentDecisions?.at(-1),previous=old.experimentDecisions?.at(-1);
      const conclusion=fieldDeltas(old,row,[['conclusion','实验结论'],['collected','回收日期']]);
      const decisionChanged=current?.at!==previous?.at||current?.outcome!==previous?.outcome||current?.reason!==previous?.reason;
      if(decisionChanged)conclusion.push(delta('outcome','回收决策',previous?.outcome,current?.outcome));
      const newReason=row.conclusion!==old.conclusion&&(row.conclusionChangeReason!==old.conclusionChangeReason||row.conclusionChangeAt!==old.conclusionChangeAt)?row.conclusionChangeReason:'';
      add('experiment.result',conclusion,{segment,reason:auditText(newReason||(decisionChanged?current?.reason:'')),effectiveDate:row.collected||null});
    }
  }
  const samples=sampleDifference(old,row);
  if(samples)events.push({action:'experiment.data',...samples});
  if(!events.length&&old){
    // Represent modifications to unstructured fields without storing their contents.
    const ignored=new Set(['logs','updated','rank','archived']);
    const changed=Object.keys({...old,...row}).some(key=>!ignored.has(key)&&JSON.stringify(old[key])!==JSON.stringify(row[key]));
    if(changed)events.push({action:'demand.edit',changes:[]});
  }
  return events;
}
async function auditPrevious(db,company,changes){
  const previous=new Map();
  for(let i=0;i<changes.length;i+=8){
    const keys=changes.slice(i,i+8).map(c=>[c.c,c.k]);
    const from=company?'company_records WHERE company_id=? AND':'workspace_records WHERE';
    const stmt=db.prepare('SELECT collection,record_id,payload FROM '+from+
      " (collection,record_id) IN (SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?))");
    const {results}=await stmt.bind(...(company?[company]:[]),JSON.stringify(keys)).all();
    for(const r of results)previous.set(r.collection+'/'+r.record_id,JSON.parse(r.payload));
  }
  await hydrateSidDaily(db,company,[...previous.values()]);
  return previous;
}
async function changedRevenueDates(db,company,changes){
  // Only return changed dates: batches of daily data can span many years.
  const table=company?'company_records':'workspace_records';
  const sql=`SELECT COALESCE(json_extract(incoming.value,'$.v.date'),json_extract(old.payload,'$.date')) AS date
    FROM json_each(?) incoming LEFT JOIN ${table} old ON old.collection='revenue'
    AND old.record_id=json_extract(incoming.value,'$.k') ${company?'AND old.company_id=?':''}
    WHERE old.payload IS NOT json_extract(incoming.value,'$.v')`;
  const dates=[];let part=[],size=0;
  async function readPart(){
    const {results}=await db.prepare(sql).bind(JSON.stringify(part),...(company?[company]:[])).all();
    for(const row of results)if(row.date)dates.push(row.date);
    part=[];size=0;
  }
  for(const change of changes){
    const length=new TextEncoder().encode(JSON.stringify(change)).length;
    if(size+length>900000&&part.length)await readPart();
    part.push(change);size+=length+1;
  }
  if(part.length)await readPart();
  return dates;
}
export async function workspaceAuditStatements(db,company,changes,actor,requestId,guard,fromBackup=false){
  const scoped=changes.filter(c=>c.c==='demands'||c.c==='revenue');
  if(!scoped.length)return [];
  const demands=scoped.filter(c=>c.c==='demands');
  const previous=await auditPrevious(db,company,demands);
  const at=new Date().toISOString(),who=auditIdentity(actor),companyId=company||'default',entries=[],batch=[];
  const editedIds=[];
  for(const {c,k,v} of demands){
    const old=previous.get(c+'/'+k);
    const demandId=Number(k),restoring=fromBackup&&!old&&v;
    const events=restoring?[{action:'demand.restore',changes:[]}]:demandAudit(old,v);
    const legacy=(restoring?v:old)?.logs?.length||0;
    for(const event of events)entries.push({demandId,legacy,...event});
    if(events.length)editedIds.push(demandId);
  }
  // A bulk priority reorder is one deliberate user action.
  if(editedIds.length&&who.kind==='user')batch.push(usageDemandEditStatement(db,{companyId,actor,
    eventId:crypto.randomUUID(),demandId:editedIds.length===1?editedIds[0]:null,...guard,at}));
  const days=(await changedRevenueDates(db,company,scoped.filter(c=>c.c==='revenue'))).sort();
  if(days.length){
    entries.push({action:'revenue.import',legacy:0,dataStart:days[0],dataEnd:days.at(-1),
      changes:[delta('records','经营记录','',days.length+' 条')]});
  }
  for(let i=0;i<entries.length;i+=20){
    const part=entries.slice(i,i+20);
    batch.push(db.prepare(`INSERT INTO audit_events(company_id,demand_id,action,at,actor_kind,actor_id,actor_label,delegated_by,request_id,legacy_count,detail)
      SELECT ?,json_extract(value,'$.demandId'),json_extract(value,'$.action'),?,?,?,?,?,?,json_extract(value,'$.legacy'),value
      FROM json_each(?) WHERE EXISTS (${guard.guardSql})`).bind(companyId,at,who.kind,who.id,who.label,who.delegatedBy,requestId,JSON.stringify(part),...guard.guardArgs));
  }
  return batch;
}
export function restoreAuditStatement(db,{scope,id,applying,target,company,actor}){
  const who=auditIdentity(actor);
  return db.prepare(`INSERT INTO audit_events(company_id,demand_id,action,at,actor_kind,actor_id,actor_label,delegated_by,request_id,legacy_count,detail)
    SELECT ?,json_extract(item.value,'$.v.id'),'demand.restore',?,?,?,?,?,?,json_array_length(item.value,'$.v.logs'),'{"changes":[]}'
    FROM backup_restore_parts part,json_each(part.payload) item WHERE part.scope=? AND part.id=? AND ${applying}
    AND json_extract(item.value,'$.c')='demands' AND NOT EXISTS(SELECT 1 FROM ${target} old WHERE
      ${company?'old.company_id=part.scope AND ':''}old.collection='demands' AND old.record_id=json_extract(item.value,'$.k'))`)
    .bind(scope,new Date().toISOString(),who.kind,who.id,who.label,who.delegatedBy,id,scope,id,scope,id);
}
export async function readAudit(db,companyId,demandId,{restricted=false,before=null,after=null,principal=''}={}){
  const args=[companyId,demandId],conditions=['company_id=?','demand_id=?'];
  conditions.push('NOT EXISTS (SELECT 1 FROM demand_visibility WHERE company_id=? AND demand_id=? AND is_private=1 AND principal<>?)');
  args.push(companyId,demandId,principal);
  if(after!==null){
    conditions.push('id>?');args.push(after);
  }
  if(before!==null&&before!==undefined&&before!==''){
    if(!Number.isSafeInteger(Number(before))||Number(before)<=0)throw Object.assign(Error('操作记录游标无效'),{status:400});
    conditions.push('id<?');args.push(Number(before));
  }
  if(restricted){
    conditions.push("action IN ("+memberAuditActions.map(()=>'?').join(',')+")");args.push(...memberAuditActions);
  }
  const {results}=await db.prepare('SELECT * FROM audit_events WHERE '+conditions.join(' AND ')+' ORDER BY id '+(after===null?'DESC':'ASC')+' LIMIT 51').bind(...args).all();
  const events=results.slice(0,50).map(r=>{
    const d=JSON.parse(r.detail);
    return {id:r.id,at:r.at,actor:{kind:r.actor_kind,id:r.actor_id,label:r.actor_label},action:r.action,label:auditLabels[r.action],
      ...(d.referenceId?{referenceId:d.referenceId}:{}),changes:d.changes||[],effectiveDate:d.effectiveDate||null,dataStart:d.dataStart||null,dataEnd:d.dataEnd||null,
      segment:d.segment||null,reason:d.reason||'',delegatedBy:r.delegated_by,requestId:r.request_id};
  });
  const legacy=restricted?[]:(await db.prepare('SELECT legacy_count FROM audit_events WHERE company_id=? AND demand_id=? AND NOT EXISTS(SELECT 1 FROM demand_visibility WHERE company_id=? AND demand_id=? AND is_private=1 AND principal<>?) ORDER BY id LIMIT 1').bind(companyId,demandId,companyId,demandId,principal).all()).results;
  return {events,next:results.length>50?events.at(-1).id:null,legacyCount:restricted?0:legacy[0]?.legacy_count??null};
}
export async function auditRequestKey(db,company,actor,requestId,content){
  if(!requestId)return null;
  if(typeof requestId!=='string'||!/^[a-zA-Z0-9_-]{1,100}$/.test(requestId))throw Object.assign(Error('请求编号无效'),{status:400});
  const who=auditIdentity(actor);
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(actor?.requestFingerprint??content));
  const signature=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
  const args=[company||'default',who.id,requestId];
  async function lookup(){
    const {results}=await db.prepare('SELECT revision,signature FROM workspace_write_receipts WHERE company_id=? AND actor_id=? AND request_id=?').bind(...args).all();
    if(results.length&&results[0].signature!==signature)throw Object.assign(Error('同一请求编号已用于其他修改'),{status:409});
    return results[0]?.revision??null;
  }
  function receipt(revision,{guardSql,guardArgs}){
    return db.prepare('INSERT INTO workspace_write_receipts(company_id,actor_id,request_id,signature,revision) SELECT ?,?,?,?,? WHERE EXISTS ('+guardSql+')')
      .bind(...args,signature,revision,...guardArgs);
  }
  return {lookup,receipt};
}

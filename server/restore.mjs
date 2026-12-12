import {privateAccessPlan,visibilityPrincipal} from './visibility.mjs';
import {restoreAuditStatement} from './audit.mjs';
import {splitSidChange,hydrateSidDaily} from './sid-storage.mjs';
// Uploaded parts are invisible to workspace reads. The final D1/SQLite batch
// claims the expected revision and inserts every staged record in one transaction.
const restoreTTL=24*60*60*1000;
const restorePartBytes=1024*1024;
const restoreEncoder=new TextEncoder();
function restoreError(message,status=400){throw Object.assign(new Error(message),{status});}
async function restoreJob(db,scope,id){
  const {results}=await db.prepare('SELECT revision,parts,state,expires_at,principal,access_revision FROM backup_restore_jobs WHERE scope=? AND id=?').bind(scope,id).all();
  return results[0];
}
async function beginRestore(db,company,scope,op,now,principal,rosterRevision){
  if(!Number.isSafeInteger(op.revision)||op.revision<0||!Number.isSafeInteger(op.parts)||op.parts<1)restoreError('备份版本或分包数无效');
  const revisionAvailable=company?'EXISTS (SELECT 1 FROM company_profiles WHERE id=? AND revision=?)':
    'COALESCE((SELECT revision FROM workspace_head WHERE id=1),0)=?';
  const args=company?[company,op.revision]:[op.revision];
  await db.batch([
    db.prepare('DELETE FROM workspace_sid_restore WHERE (scope,id) IN (SELECT scope,id FROM backup_restore_jobs WHERE expires_at<=?)').bind(now),
    db.prepare('DELETE FROM backup_restore_jobs WHERE expires_at<=?').bind(now),
    db.prepare(`INSERT INTO backup_restore_jobs(scope,id,revision,parts,state,expires_at,principal,access_revision)
      SELECT ?,?,?,?,'open',?,?,? WHERE ${revisionAvailable} ON CONFLICT(scope,id) DO NOTHING`)
      .bind(scope,op.id,op.revision,op.parts,now+restoreTTL,principal,rosterRevision??null,...args)
  ]);
  const job=await restoreJob(db,scope,op.id);
  if(!job||job.principal!==principal||job.revision!==op.revision||job.parts!==op.parts)restoreError('工作区或备份已变化，请刷新后重新导入',409);
  if(job.state==='complete')return {complete:true,revision:job.revision+1};
  const {results:[progress]}=await db.prepare('SELECT COUNT(*) AS received FROM backup_restore_parts WHERE scope=? AND id=?').bind(scope,op.id).all();
  return {complete:false,revision:job.revision,received:progress.received,expiresAt:job.expires_at};
}
async function stageRestore(db,scope,op,job,now,validate){
  if(!Number.isSafeInteger(op.index)||op.index<0||op.index>=job.parts||!Array.isArray(op.changes)||!op.changes.length)
    restoreError('备份分包编号或内容无效');
  // Only the server can create SID references. Validate original arrays first.
  await validate(op.changes);
  const core=[],pages=[];
  for(const input of op.changes){
    const split=await splitSidChange(input);
    if(restoreEncoder.encode(JSON.stringify(split.change.v)).length>900000)restoreError('单条记录超过 900 KB',413);
    core.push(split.change);
    for(const page of split.pages)pages.push(page);
  }
  const payload=JSON.stringify(core);
  if(restoreEncoder.encode(payload).length>restorePartBytes)restoreError('备份分包过大',413);
  // Insert the parent last. A retransmission can never attach extra pages to
  // a part already received, including an inline part from an earlier release.
  const available=`SELECT 1 FROM backup_restore_jobs j WHERE j.scope=? AND j.id=? AND j.state='open'
    AND j.principal=? AND j.expires_at=? AND j.expires_at>? AND NOT EXISTS
    (SELECT 1 FROM backup_restore_parts b WHERE b.scope=j.scope AND b.id=j.id AND b.part=?)`;
  const guard=[scope,op.id,job.principal,job.expires_at,now,op.index];
  const batch=[];
  let group=[],bytes=0;
  function flush(){
    if(!group.length)return;
    batch.push(db.prepare(`INSERT INTO workspace_sid_restore(scope,id,part,demand_id,segment,page,hash,payload)
      SELECT ?,?,?,value->>'$.demand',value->>'$.segment',value->>'$.page',value->>'$.hash',value->>'$.payload'
      FROM json_each(?) WHERE EXISTS(${available})`).bind(scope,op.id,op.index,JSON.stringify(group),...guard));
    group=[];bytes=0;
  }
  for(const page of pages){
    const length=restoreEncoder.encode(JSON.stringify(page)).length+1;
    if(bytes+length>850000)flush();
    group.push(page);bytes+=length;
  }
  flush();
  batch.push(db.prepare(`INSERT INTO backup_restore_parts(scope,id,part,payload)
    SELECT ?,?,?,? WHERE EXISTS(${available})`).bind(scope,op.id,op.index,payload,...guard));
  const saved=(await db.batch(batch)).at(-1);
  if(!saved.meta.changes){
    const {results:[part]}=await db.prepare('SELECT payload FROM backup_restore_parts WHERE scope=? AND id=? AND part=?')
      .bind(scope,op.id,op.index).all();
    if(!part||part.payload!==payload&&part.payload!==JSON.stringify(op.changes))
      restoreError('备份分包与之前上传的内容不一致或已过期，请重新导入',409);
  }
  return {part:op.index};
}
async function finishRestore(db,company,scope,id,job,now,actor,validate){
  const ready=company?'EXISTS (SELECT 1 FROM company_profiles WHERE id=? AND revision=?)':
    'EXISTS (SELECT 1 FROM workspace_head WHERE id=1 AND revision=?)';
  const args=company?[company,job.revision]:[job.revision];
  const target=company?'company_records':'workspace_records';
  const savedIds=[],equivalent=[];
  let stagedPages=0;
  for(let index=0;index<job.parts;index++){
    const {results:[part]}=await db.prepare('SELECT payload FROM backup_restore_parts WHERE scope=? AND id=? AND part=?').bind(scope,id,index).all();
    if(!part){
      if((await restoreJob(db,scope,id))?.state==='complete')return {complete:true,revision:job.revision+1};
      restoreError('备份分包未传齐',409);
    }
    const changes=JSON.parse(part.payload);
    const rows=changes.filter(c=>c.c==='demands').map(c=>c.v);
    for(const row of rows)for(const stage of [...(row.segmentHistory||[]),row])stagedPages+=stage?.sidDaily?.pages||0;
    await hydrateSidDaily(db,company,rows,{restore:{scope,id,part:index}});
    await validate(changes);
    const candidates=new Map();
    for(const row of rows){
      if(actor?.demandPolicy?.afterSave)savedIds.push(row.id);
      if(row.sidDaily?.length||row.segmentHistory?.some(s=>s?.sidDaily?.length))candidates.set(String(row.id),row);
    }
    if(!candidates.size)continue;
    // The same demand may still be inline in one generation and paged in
    // another. Compare complete logical rows under the revision guard below.
    const {results:old}=await db.prepare(`SELECT record_id,payload FROM ${target} WHERE ${company?'company_id=? AND ':''}
      collection='demands' AND record_id IN (SELECT value FROM json_each(?))`)
      .bind(...(company?[company]:[]),JSON.stringify([...candidates.keys()])).all();
    for(const {record_id,payload} of old){
      const previous=JSON.parse(payload);
      await hydrateSidDaily(db,company,[previous]);
      if(JSON.stringify(previous)!==JSON.stringify(candidates.get(record_id)))restoreError('备份编号冲突，整批未导入。请刷新后核对冲突记录。',409);
      equivalent.push(record_id);
    }
  }
  const grant=actor?.assignmentEntitlement||actor?.entitlement;
  const rosterGuard=grant?" AND COALESCE((SELECT revision FROM company_access_configs WHERE company_id=?),0)=? AND (? IS NULL OR (julianday('now')-2440587.5)*86400000<=?)":'';
  const rosterArgs=grant?[scope,grant.revision,grant.expiresAt,grant.expiresAt]:[];
  const applying="EXISTS (SELECT 1 FROM backup_restore_jobs WHERE scope=? AND id=? AND state='applying')";
  const recordType="json_extract(item.value,'$.c')",rawKey="json_extract(item.value,'$.k')",rawRecord="json_extract(item.value,'$.v')";
  // Old uploads identify revenue by date and scene, including jobs staged before the schema upgrade.
  const adType="coalesce(json_extract(item.value,'$.v.adType1'),'')",workstream="coalesce(json_extract(item.value,'$.v.workstreamId'),'')";
  const recordId=`CASE WHEN ${recordType}='revenue' AND (${adType}<>'' OR ${workstream}<>'') THEN json_array(json_extract(item.value,'$.v.date'),json_extract(item.value,'$.v.scene'),${adType},${workstream}) ELSE ${rawKey} END`;
  const record=`CASE WHEN ${recordType}='assistantItems' THEN json_remove(${rawRecord},'$.focusDate') ELSE ${rawRecord} END`;
  // A report can also be appended outside the workspace CAS. Accept an already
  // saved, identical snapshot even if its first-saved timestamp is different.
  const reportFields=['mode','start','end','through','scope','markdown','sinceAt','observedThroughAt','weekDecisions','comparison.kind','comparison.start','comparison.end'];
  const sameReport=reportFields.map(key=>`json_extract(old.payload,'$.${key}') IS json_extract(item.value,'$.v.${key}')`).join(' AND ');
  const insert=db.prepare(`INSERT INTO ${target}(${company?'company_id,':''}collection,record_id,payload,record_version)
    SELECT ${company?'part.scope,':''}${recordType},${recordId},${record},?
    FROM backup_restore_parts part, json_each(part.payload) item
    WHERE part.scope=? AND part.id=? AND ${applying}
      AND NOT EXISTS(SELECT 1 FROM ${target} old WHERE ${company?'old.company_id=part.scope AND ':''}
        old.collection=${recordType} AND old.record_id=${recordId} AND
        (old.payload=${record} OR (old.collection='demands' AND old.record_id IN (SELECT value FROM json_each(?)))
        OR (old.collection='reportHistory' AND ${sameReport})))`).bind('r'+(job.revision+1),scope,id,scope,id,JSON.stringify(equivalent));
  const batch=[];
  if(!company)batch.push(db.prepare("INSERT OR IGNORE INTO workspace_head(id,revision,token) VALUES(1,0,'')"));
  const claim=batch.length;
  const permitted=actor?.workAssistant===false?"AND NOT EXISTS(SELECT 1 FROM backup_restore_parts p,json_each(p.payload) item WHERE p.scope=backup_restore_jobs.scope AND p.id=backup_restore_jobs.id AND json_extract(item.value,'$.c')='assistantItems')":'';
  batch.push(
    db.prepare(`UPDATE backup_restore_jobs SET state='applying' WHERE scope=? AND id=? AND state='open' AND expires_at>? AND expires_at=? AND principal=?
      AND parts=(SELECT COUNT(*) FROM backup_restore_parts WHERE scope=? AND id=?)
      AND ?=(SELECT COUNT(*) FROM workspace_sid_restore WHERE scope=? AND id=?) AND ${ready} ${permitted}${rosterGuard}`)
      .bind(scope,id,Date.now(),job.expires_at,job.principal,scope,id,stagedPages,scope,id,...args,...rosterArgs),
    db.prepare(`INSERT INTO demand_visibility(company_id,demand_id,principal,is_private,titles)
      SELECT part.scope,json_extract(item.value,'$.v.id'),?,CASE WHEN json_extract(item.value,'$.v.visibility')='private' THEN 1 ELSE 0 END,json_array(json_extract(item.value,'$.v.title'))
      FROM backup_restore_parts part,json_each(part.payload) item WHERE part.scope=? AND part.id=? AND ${applying}
      AND ?<>'' AND json_extract(item.value,'$.c')='demands' AND NOT EXISTS(SELECT 1 FROM ${target} old WHERE
        ${company?'old.company_id=part.scope AND ':''}old.collection='demands' AND old.record_id=json_extract(item.value,'$.k'))
      ON CONFLICT(company_id,demand_id) DO UPDATE SET is_private=excluded.is_private`)
      .bind(visibilityPrincipal(actor),scope,id,scope,id,visibilityPrincipal(actor)),
    restoreAuditStatement(db,{scope,id,applying,target,company,actor}),
    db.prepare(`INSERT INTO workspace_sid_pages(company_id,demand_id,segment,page,hash,payload)
      SELECT p.scope,p.demand_id,p.segment,p.page,p.hash,p.payload FROM workspace_sid_restore p
      WHERE p.scope=? AND p.id=? AND ${applying} AND NOT EXISTS(SELECT 1 FROM ${target} old WHERE
        ${company?'old.company_id=p.scope AND ':''}old.collection='demands' AND old.record_id=p.demand_id)`).bind(scope,id,scope,id),
    insert,
    db.prepare(`INSERT INTO assistant_focus(company_id,item_id,principal,focus_date)
      SELECT part.scope,${recordId},?,json_extract(item.value,'$.v.focusDate') FROM backup_restore_parts part,json_each(part.payload) item
      WHERE part.scope=? AND part.id=? AND ${recordType}='assistantItems' AND json_extract(item.value,'$.v.focusDate')<>'' AND ${applying}
      ON CONFLICT(company_id,item_id,principal) DO UPDATE SET focus_date=excluded.focus_date`).bind(visibilityPrincipal(actor),scope,id,scope,id),
    company?db.prepare(`UPDATE company_profiles SET revision=revision+1, token=? WHERE id=? AND ${applying}`).bind(id,company,scope,id):
      db.prepare(`UPDATE workspace_head SET revision=revision+1, token=? WHERE id=1 AND ${applying}`).bind(id,scope,id),
    db.prepare(`INSERT INTO demand_change_feed(company_id,revision,operation,items)
      SELECT ?,?,'restore',json_group_array(json_object('id',CAST(json_extract(item.value,'$.k') AS INTEGER),'action','save'))
      FROM backup_restore_parts part,json_each(part.payload) item WHERE part.scope=? AND part.id=? AND ${recordType}='demands' AND ${applying} HAVING count(*)>0`)
      .bind(scope,job.revision+1,scope,id,scope,id),
    db.prepare(`DELETE FROM workspace_sid_restore WHERE scope=? AND id=? AND ${applying}`).bind(scope,id,scope,id),
    db.prepare(`DELETE FROM backup_restore_parts WHERE scope=? AND id=? AND ${applying}`).bind(scope,id,scope,id),
    db.prepare("UPDATE backup_restore_jobs SET state='complete',expires_at=? WHERE scope=? AND id=? AND state='applying'").bind(now+restoreTTL,scope,id)
  );
  let result;
  try{result=await db.batch(batch);}
  catch(error){
    if(String(error?.message).includes('revenue scope overlap'))restoreError('备份与已有经营汇总的维度重叠，整批未导入。请核对后从经营监控导入完整分区。',409);
    if(String(error?.message).includes('UNIQUE constraint failed'))restoreError('备份编号冲突，整批未导入。请刷新后核对冲突记录。',409);
    throw error;
  }
  if(!result[claim].meta.changes&&(await restoreJob(db,scope,id))?.state!=='complete')
    restoreError('备份分包未传齐、已过期或工作区已更新。请刷新后重新导入。',409);
  if(result[claim].meta.changes&&savedIds.length)setTimeout(()=>actor.demandPolicy.afterSave(actor,job.revision+1,savedIds,[...actor.policyFields]),0);
  return {complete:true,revision:job.revision+1};
}
export async function restoreBackup(db,company,op,identify,collections,actor,validateObservationDates){
  if(!op||typeof op.id!=='string'||!/^[a-f0-9]{64}$/.test(op.id))restoreError('备份恢复编号无效');
  const now=Date.now(),scope=company||'default';
  if(op.action==='begin')return beginRestore(db,company,scope,op,now,visibilityPrincipal(actor),actor?.assignmentEntitlement?.revision);
  const job=await restoreJob(db,scope,op.id);
  if(!job||job.principal!==visibilityPrincipal(actor)||job.expires_at<=now)restoreError('备份恢复任务不存在或已过期，请重新导入',404);
  if(!['part','commit'].includes(op.action))restoreError('未知备份恢复操作');
  if(job.state==='complete')return {complete:true,revision:job.revision+1};
  if(job.access_revision!=null&&job.access_revision!==actor?.assignmentEntitlement?.revision)restoreError('成员名册已变化，请重新开始恢复',409);
  const demands=new Set();
  async function validate(changes){
    for(const change of changes){
      if(!change||!collections.includes(change.c)||typeof change.k!=='string'||!change.k||change.k.length>1024||
         !change.v||identify(change.c,change.v)!==change.k&&!(change.c==='revenue'&&change.k===JSON.stringify([change.v.date,change.v.scene])))restoreError('备份记录的类型或编号无效');
      if(change.c==='demands'){
        if(demands.has(change.k))restoreError('备份包含重复需求编号',409);
        demands.add(change.k);
      }
    }
    await privateAccessPlan(db,company,changes,actor);
    await validateObservationDates(db,company,changes);
  }
  return op.action==='part'?stageRestore(db,scope,op,job,now,validate):finishRestore(db,company,scope,op.id,job,now,actor,validate);
}

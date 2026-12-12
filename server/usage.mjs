const usageActions = ['experiment.view','demand.edit','revenue.view','standup.open','standup.copy'];
const usageUuid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
function usageDay(now, offset=0) {
  return new Date(now.getTime() + (8 + 24*offset)*3600000).toISOString().slice(0,10);
}
function usageActor(actor) {
  return JSON.stringify([actor.issuer,actor.subject]);
}

// The caller supplies a server-built compare-and-swap guard and includes this insert
// in the same transaction as the accepted edit. Background services are excluded.
export function usageDemandEditStatement(db, {companyId,actor,eventId,demandId,guardSql,guardArgs,at}) {
  return db.prepare(`INSERT INTO usage_events(company_id,actor_id,event_id,action,object_id,occurred_at,day)
    SELECT ?,?,?,'demand.edit',?,?,? WHERE EXISTS (${guardSql})
    ON CONFLICT(company_id,actor_id,event_id) DO NOTHING`)
    .bind(companyId,usageActor(actor),eventId,demandId==null?'':String(demandId),at,usageDay(new Date(at)),...guardArgs);
}

// Finalize the *whole* closed calendar month before dropping its first expired row.
// The rollup and delete share a transaction. Repeated batches never replace a total
// with a partial count, and only aggregate numbers survive after the raw rows age out.
export async function pruneUsage(db, now=new Date()) {
  const cutoff = usageDay(now,-89);
  const expired = db.prepare('SELECT company_id,substr(day,1,7) month FROM usage_events WHERE day<? ORDER BY day LIMIT 1').bind(cutoff);
  const {results:[target]} = await expired.all();
  if (!target) return {deleted:0,more:false};
  const {company_id:company,month} = target;
  const rollup = db.prepare(`WITH source AS (
      SELECT actor_id,action FROM usage_events WHERE company_id=? AND day BETWEEN ? AND ?
      AND NOT EXISTS (SELECT 1 FROM usage_monthly WHERE company_id=? AND month=? AND action='*')
    ), counts AS (
      SELECT action,COUNT(DISTINCT actor_id) users,COUNT(*) events FROM source GROUP BY action
      UNION ALL SELECT '*',COUNT(DISTINCT actor_id),COUNT(*) FROM source HAVING COUNT(*)>0
    )
    INSERT OR IGNORE INTO usage_monthly(company_id,month,action,users,events)
    SELECT ?,?,action,users,events FROM counts`)
    .bind(company,month+'-01',month+'-31',company,month,company,month);
  const purge = db.prepare(`DELETE FROM usage_events WHERE rowid IN (
    SELECT rowid FROM usage_events WHERE company_id=? AND day BETWEEN ? AND ? AND day<? ORDER BY day LIMIT 1000)`)
    .bind(company,month+'-01',month+'-31',cutoff);
  const [,removed] = await db.batch([rollup,purge]);
  return {deleted:Number(removed.meta.changes),more:(await expired.all()).results.length>0};
}

async function usageSummary(db,company,days,now) {
  const start=usageDay(now,1-days),end=usageDay(now);
  const monthFloor=new Date(end+'T00:00:00Z');
  monthFloor.setUTCDate(1);monthFloor.setUTCMonth(monthFloor.getUTCMonth()-11);
  const first=monthFloor.toISOString().slice(0,7);
  const {results} = await db.prepare(`WITH recent AS (
      SELECT rowid event_order,actor_id,object_id,action,occurred_at FROM usage_events WHERE company_id=? AND day BETWEEN ? AND ?
    ), timeline AS (
      SELECT *,MAX(CASE WHEN action='standup.open' THEN occurred_at END) OVER (
        PARTITION BY actor_id,object_id ORDER BY occurred_at,event_order ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
      ) last_open FROM recent WHERE action IN ('standup.open','standup.copy')
    ), copies AS (
      SELECT actor_id,object_id,ROUND((julianday(occurred_at)-julianday(last_open))*86400000) elapsed_ms,
        ROW_NUMBER() OVER (PARTITION BY actor_id,object_id ORDER BY occurred_at,event_order) position
      FROM timeline WHERE action='standup.copy' AND last_open IS NOT NULL
    ), drafts AS (
      SELECT actor_id,object_id,MAX(action='standup.open') opened,MAX(action='standup.copy') copied FROM timeline
      GROUP BY actor_id,object_id
    ), archived AS (
      SELECT month,users,events FROM usage_monthly WHERE company_id=? AND month>=? AND action='*'
    )
    SELECT 'feature' kind,action label,COUNT(DISTINCT actor_id) users,COUNT(*) events FROM recent GROUP BY action
    UNION ALL SELECT 'window','',COUNT(DISTINCT actor_id),COUNT(*) FROM recent
    UNION ALL SELECT 'drafts','',COALESCE(SUM(opened),0),COALESCE(SUM(opened*copied),0) FROM drafts
    UNION ALL SELECT 'ordered','',0,COUNT(*) FROM copies WHERE position=1
    UNION ALL SELECT 'timing','',COUNT(*),AVG(elapsed_ms) FROM copies WHERE position=1 AND elapsed_ms>0
    UNION ALL SELECT 'expired',MIN(day),0,0 FROM usage_events WHERE company_id=? AND day<?
    UNION ALL SELECT 'month',month,users,events FROM archived
    UNION ALL SELECT 'month',substr(day,1,7),COUNT(DISTINCT actor_id),COUNT(*) FROM usage_events
      WHERE company_id=? AND day BETWEEN ? AND ? AND substr(day,1,7) NOT IN (SELECT month FROM archived)
      GROUP BY substr(day,1,7)`).bind(company,start,end,company,first,company,usageDay(now,-89),company,first+'-01',end).all();
  const byAction=new Map(results.filter(row=>row.kind==='feature').map(row=>[row.label,row]));
  const features=usageActions.map(action=>({action,events:byAction.get(action)?.events||0,users:byAction.get(action)?.users||0}));
  const drafts=results.find(row=>row.kind==='drafts');
  const ordered=results.find(row=>row.kind==='ordered').events,timing=results.find(row=>row.kind==='timing');
  const months=results.filter(row=>row.kind==='month').map(row=>({month:row.label,activeUsers:row.users,events:row.events}))
    .sort((a,b)=>b.month.localeCompare(a.month));
  return {days,start,end,activeUsers:results.find(row=>row.kind==='window').users,features,
    funnel:{openedDrafts:drafts.users,copiedDrafts:ordered},
    draftTiming:{samples:timing.users,meanMs:timing.events,unordered:drafts.events-ordered},
    oldestExpiredDay:results.find(row=>row.kind==='expired').label,months};
}

function usageObject(action,id) {
  if (action==='revenue.view') return id==null || id==='' ? '' : null;
  if (action==='experiment.view') return typeof id==='string' && /^[1-9]\d{0,15}$/.test(id) && Number.isSafeInteger(Number(id)) ? id : null;
  if (action==='standup.open' || action==='standup.copy') {
    return typeof id==='string' && (usageUuid.test(id) || /^[a-f\d]{64}$/i.test(id)) ? id.toLowerCase() : null;
  }
  return null;
}
function usageReply(data,status=200) {
  return Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}
function usageOriginAllowed(request) {
  const site=request.headers.get('sec-fetch-site');
  if (site && !['same-origin','none'].includes(site)) return false;
  const origin=request.headers.get('origin');
  if (!origin || origin===new URL(request.url).origin) return true;
  try {
    // The local server constructs requests on localhost behind the company's trusted proxy.
    return new URL(request.url).hostname==='localhost' && new URL(origin).host===request.headers.get('host');
  } catch { return false; }
}

export async function usageApi(request,db,companyId,verified,now=new Date()) {
  if (!verified?.issuer || !verified.subject) return usageReply({error:'请先登录'},401);
  const url=new URL(request.url);
  if (url.pathname==='/api/usage/summary') {
    if (request.method!=='GET') return usageReply({error:'仅支持查询'},405);
    if (!verified.owner && !verified.managementRole) return usageReply({error:'仅管理员可查看使用情况'},403);
    const period=url.searchParams.get('days')??'7';
    if (!['7','30'].includes(period)) return usageReply({error:'请选择近 7 天或近 30 天'},400);
    await pruneUsage(db,now);
    return usageReply(await usageSummary(db,companyId,Number(period),now));
  }
  if (url.pathname!=='/api/usage/events') return usageReply({error:'未知用量接口'},404);
  if (request.method!=='POST') return usageReply({error:'请提交通知'},405);
  if (!usageOriginAllowed(request)) return usageReply({error:'只能从本工作台上报'},403);
  if (!request.headers.get('content-type')?.startsWith('application/json')) return usageReply({error:'请提交 JSON'},415);
  if (Number(request.headers.get('content-length'))>2048) return usageReply({error:'用量事件过大'},413);
  const raw=await request.text();
  if (new TextEncoder().encode(raw).length>2048) return usageReply({error:'用量事件过大'},413);
  let body;
  try {body=JSON.parse(raw);} catch {return usageReply({error:'无效的事件 JSON'},400);}
  if (!body || typeof body!=='object' || Array.isArray(body) || Object.keys(body).some(k=>!['action','objectId','eventId'].includes(k)) ||
      typeof body.eventId!=='string' || !usageUuid.test(body.eventId)) return usageReply({error:'事件编号或字段无效'},400);
  if (!verified.owner && !verified.managementRole && !verified.allowedUsageActions?.includes(body.action)) return usageReply({error:'当前成员不能上报该动作'},403);
  const objectId=usageObject(body.action,body.objectId);
  if (objectId===null) return usageReply({error:'动作或对象编号无效'},400);
  await pruneUsage(db,now);
  const actor=usageActor(verified),id=body.eventId.toLowerCase();
  const [saved]=await db.batch([db.prepare(`INSERT INTO usage_events(company_id,actor_id,event_id,action,object_id,occurred_at,day)
    VALUES(?,?,?,?,?,?,?) ON CONFLICT(company_id,actor_id,event_id) DO NOTHING`)
    .bind(companyId,actor,id,body.action,objectId,now.toISOString(),usageDay(now))]);
  if (saved.meta.changes) return usageReply({added:true},201);
  const {results:[prior]}=await db.prepare('SELECT action,object_id FROM usage_events WHERE company_id=? AND actor_id=? AND event_id=?')
    .bind(companyId,actor,id).all();
  if (prior?.action!==body.action || prior.object_id!==objectId) return usageReply({error:'事件编号已被使用'},409);
  return usageReply({added:false});
}

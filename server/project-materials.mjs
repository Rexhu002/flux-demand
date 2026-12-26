// A link proves no reading. Receipt reporters and readers are separate grants.
// No server here follows a URL or requests a document from another system.
const materialReport='project.materials.record',materialRead='project.materials.summary';
const materialAnchor=(c,id,record,digest)=>digest(['external-prd',c.company,id,c.service.id,c.service.generation,record.version]);
const materialProvider=a=>a.enabled&&a.actions.includes(materialReport)&&a.actions.includes('project.materials.read');
const materialProviders=(apps,id)=>apps.filter(a=>materialProvider(a)&&a.demandIds.includes(id));
export const materialGrants=apps=>apps.filter(materialProvider).flatMap(a=>
  a.demandIds.map(id=>[a.id,a.generation,id,a.fingerprint]));

async function materialReceipts(company,id,providers,select,guard){
  if(!providers.length)return [];
  const keys=providers.map(a=>[a.id,a.generation,a.fingerprint]);
  const rows=await select(`SELECT p.connector,p.revision,p.state,p.source_version sourceVersion,
    p.observed_at observedAt,p.expires_at expiresAt,
    CASE WHEN p.state='summary' AND p.expires_at>strftime('%Y-%m-%dT%H:%M:%fZ','now') THEN p.outline END outline,
    (SELECT h.source_version FROM project_materials h WHERE h.company=p.company AND h.demand=p.demand
      AND h.connector=p.connector AND h.generation=p.generation AND h.state='summary'
      AND h.revision>coalesce((SELECT max(f.revision) FROM project_materials f WHERE f.company=p.company AND f.demand=p.demand
        AND f.connector=p.connector AND f.generation=p.generation AND f.state='unavailable'),0)
      ORDER BY h.revision DESC LIMIT 1) readVersion
    FROM json_each(?) g JOIN agent_connectors a ON a.company=? AND a.connector=g.value->>0 AND a.enabled=1
      AND a.generation=g.value->>1 AND a.fingerprint=g.value->>2
    JOIN project_materials p ON p.company=a.company AND p.demand=? AND p.connector=a.connector
      AND p.generation=a.generation AND p.fingerprint=a.fingerprint
    WHERE p.revision=(SELECT max(h.revision) FROM project_materials h WHERE h.company=p.company
      AND h.demand=p.demand AND h.connector=p.connector AND h.generation=p.generation) AND EXISTS(${guard.sql}) ORDER BY p.connector`,
    [JSON.stringify(keys),company,id,...guard.args]);
  return rows.map(({outline,state,...m})=>({...m,source:providers.find(a=>a.id===m.connector).label,
    status:state==='unavailable'?'unavailable':outline?'summary':state==='summary'?'expired':
      m.readVersion&&m.readVersion!==m.sourceVersion?'stale':'link',
    ...(outline?JSON.parse(outline):{})}));
}

export async function materialView(ctx){
  const {only,input,fail,company,id,policy,sources,all,target}=ctx;
  if(input)fail(405,'请使用已授权的资料接入应用。');
  only();
  if(!policy.materials)return {enabled:false,items:[]};
  const apps=materialProviders(await sources(),id);
  const items=await materialReceipts(company,id,apps,all,{sql:'SELECT 1 FROM focus WHERE version=?',args:[target.version]});
  // An empty list can mean either a pending first receipt or no authorized
  // provider. The browser needs only that distinction to schedule a refresh.
  return {enabled:true,watch:apps.length>0,checkedAt:new Date().toISOString(),items};
}

export async function agentMaterialContext(ctx,id,record,scope,digest){
  const app=ctx.service,write=app.actions.includes(materialReport),read=app.actions.includes(materialRead);
  if(!write&&!read)return {};
  const providers=materialProviders(ctx.apps,id).filter(a=>read||a.id===app.id);
  const items=await materialReceipts(ctx.company,id,providers,
    async(query,args)=>(await ctx.db.prepare(query).bind(...args).all()).results,
    {sql:'SELECT 1 '+scope.sql+' AND d.record_version=?',args:[...scope.args,record.version]});
  const last=items.find(r=>r.connector===app.id);
  return {...(read?{readings:items,summaryRead:items.some(r=>r.status==='summary')}:{ }),
    ...(write?{binding:{key:await materialAnchor(ctx,id,record,digest),revision:last?.revision||0}}:{})};
}

export async function submitMaterial(ctx,id,body,tools){
  const {agentFail,agentConflict,agentReply,agentDigest,scoped,projectRecord,materials,policy}=tools;
  const app=ctx.service,company=ctx.company;
  if(!app.actions.includes(materialReport)||!app.actions.includes('project.materials.read')||!policy.materials)
    agentFail(403,'该来源未获准登记资料版本。');
  const {record,row}=await projectRecord(ctx,id);
  const {eventId,baseRevision,key,state,sourceVersion,observedAt,expiresAt,scope,summary,generated}=body;
  const valid=s=>typeof s==='string'&&/^[\w.-]{1,80}$/.test(s);
  const text=(s,n)=>typeof s==='string'&&s.length<=n&&s.trim()&&!/[\u0000-\u001f\u007f]|https?:\/\//i.test(s);
  const iso=s=>typeof s==='string'&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s;
  const fields=['schemaVersion','eventId','baseRevision','key','state','observedAt',
    ...(state!=='unavailable'?['sourceVersion']:[]),...(state==='summary'?['expiresAt','scope','summary','generated']:[])];
  if(body.schemaVersion!==1||!valid(eventId)||!Number.isSafeInteger(baseRevision)||baseRevision<0||
    !['version','summary','unavailable'].includes(state)||!iso(observedAt)||Object.keys(body).some(k=>!fields.includes(k))||
    (state!=='unavailable'&&!valid(sourceVersion))||Date.parse(observedAt)>Date.now()+60000||
    (state==='summary'&&(!text(scope,80)||!text(summary,460)||typeof generated!=='boolean'||!iso(expiresAt)||
      expiresAt<=observedAt||Date.parse(expiresAt)-Date.parse(observedAt)>7*86400000)))
    agentFail(422,'请核对资料版本、摘要阅读范围和有效期。');
  if(!materials(row).prdUrl||key!==await materialAnchor(ctx,id,record,agentDigest))agentConflict();
  const hash=await agentDigest(fields.map(k=>body[k])),read=scoped(ctx,id);
  const replay=async()=>{
    const {results:[old]}=await ctx.db.prepare(`SELECT h.input_hash,h.revision FROM project_materials h WHERE
      h.company=? AND h.demand=? AND h.connector=? AND h.generation=? AND h.event_key=?
      AND EXISTS(SELECT 1 ${read.sql} AND d.record_version=?)`)
      .bind(company,id,app.id,app.generation,eventId,...read.args,record.version).all();
    if(old&&old.input_hash!==hash)agentConflict();
    return old;
  };
  const reply=(revision,replayed)=>agentReply({schemaVersion:1,company,demandId:id,revision,replayed},replayed?200:201);
  const old=await replay();
  if(old)return reply(old.revision,true);
  if(expiresAt&&Date.parse(expiresAt)<=Date.now())agentFail(422,'摘要已过期。');
  // An expired queued receipt must not fire the trigger that invalidates
  // the previous excerpt. Check again in SQLite's write transaction.
  const [write]=await ctx.db.batch([ctx.db.prepare(`INSERT INTO project_materials(company,demand,connector,generation,fingerprint,
    revision,event_key,input_hash,state,source_version,observed_at,received_at,expires_at,outline)
    SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,? ${read.sql} AND d.record_version=?
      AND (? IS NULL OR ?>strftime('%Y-%m-%dT%H:%M:%fZ','now'))
      AND (SELECT coalesce(max(revision),0)=? AND (max(observed_at) IS NULL OR max(observed_at)<=?) FROM project_materials
        WHERE company=? AND demand=? AND connector=? AND generation=?) ON CONFLICT DO NOTHING`)
    .bind(company,id,app.id,app.generation,app.fingerprint,baseRevision+1,eventId,hash,state,sourceVersion??null,observedAt,
      new Date().toISOString(),expiresAt??null,state==='summary'?JSON.stringify({scope,summary,generated}):null,
      ...read.args,record.version,expiresAt??null,expiresAt??null,baseRevision,observedAt,company,id,app.id,app.generation)]);
  if(write.meta.changes)return reply(baseRevision+1,false);
  const saved=await replay();
  if(!saved)agentConflict();
  return reply(saved.revision,true);
}

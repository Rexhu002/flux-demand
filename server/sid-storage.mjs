// Storage boundary only. Public API, authorization hooks, audit and backups use
// the original arrays. Never treat a client-supplied page reference as authority.
export const sidPageLimit=256*1024;
const sidEncoder=new TextEncoder();
function sidStorageError(){
  throw Object.assign(Error('实验分天数据已变化或不完整，请刷新核对。若仍无法读取，请从完整备份检查数据。'),{status:409});
}
async function sidHash(text){
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',sidEncoder.encode(text)));
  return Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('');
}
export async function splitSidChange(change){
  const pages=[];
  if(change.c!=='demands'||!change.v)return {change,pages};
  const stages=[...(change.v.segmentHistory||[]),change.v];
  let modified=false;
  for(let i=0;i<stages.length;i++){
    const samples=stages[i]?.sidDaily;
    if(!Array.isArray(samples)||!samples.length)continue;
    const parts=[];
    let rows=[],size=2;
    for(const sample of samples){
      const text=JSON.stringify(sample),n=sidEncoder.encode(text).length;
      if(n+2>sidPageLimit)throw Object.assign(Error('单个 SID 观测超过 256 KiB，请检查字段'),{status:413});
      if(size+n+1>sidPageLimit&&rows.length){parts.push('['+rows.join(',')+']');rows=[];size=2;}
      rows.push(text);size+=n+1;
    }
    parts.push('['+rows.join(',')+']');
    const hashes=await Promise.all(parts.map(sidHash));
    for(let page=0;page<parts.length;page++)pages.push({demand:change.k,segment:i+1,page,hash:hashes[page],payload:parts[page]});
    const sidDaily={format:'sid-pages-v1',count:samples.length,pages:parts.length,hash:await sidHash(hashes.join(''))};
    stages[i]={...stages[i],sidDaily};modified=true;
  }
  if(!modified)return {change,pages};
  const v={...stages.pop()};
  if(stages.length)v.segmentHistory=stages;
  return {change:{...change,v},pages};
}

// Fetch pages only for already-visible demands. Hash the ordered page digests
// against the parent we read. A concurrent update must fail closed, never join
// a prior configuration to another snapshot's observations.
export async function hydrateSidDaily(db,company,rows,{restore,home=false}={}){
  const scope=company||'default',wanted=[],segments=[];
  for(const row of rows){
    if(!row)continue;
    const stages=[...(row.segmentHistory||[]),row];
    for(let i=0;i<stages.length;i++){
      const stage=stages[i],ref=stage?.sidDaily;
      if(ref==null||Array.isArray(ref))continue;
      if(home&&(i<stages.length-1||row.archived||!(row.experimentArms?.length||row.metricGroups?.length))){delete stage.sidDaily;continue;}
      if(ref.format!=='sid-pages-v1'||!Number.isSafeInteger(ref.pages)||ref.pages<1||ref.pages>1024||
        !Number.isSafeInteger(ref.count)||ref.count<1||typeof ref.hash!=='string')sidStorageError();
      const index=segments.push({stage,ref,items:[],hashes:[]})-1;
      for(let p=0;p<ref.pages;p++)wanted.push([index,String(row.id),i+1,p]);
    }
  }
  if(!wanted.length)return rows;
  const source=restore?'workspace_sid_restore':'workspace_sid_pages';
  const condition=restore?'p.scope=? AND p.id=? AND p.part=?':'p.company_id=?';
  const args=restore?[scope,restore.id,restore.part]:[scope];
  const sql=`SELECT j.value->>0 idx,p.page,p.hash,p.payload FROM json_each(?) j
    CROSS JOIN ${source} p WHERE ${condition} AND p.demand_id=(j.value->>1)
    AND p.segment=(j.value->>2) AND p.page=(j.value->>3) ORDER BY j.key`;
  for(let start=0;start<wanted.length;start+=32){
    const keys=wanted.slice(start,start+32);
    const {results}=await db.prepare(sql).bind(JSON.stringify(keys),...args).all();
    if(results.length!==keys.length)sidStorageError();
    const digests=await Promise.all(results.map(r=>sidHash(r.payload)));
    for(const [i,r] of results.entries()){
      const s=segments[r.idx];
      if(!s||digests[i]!==r.hash||s.hashes.length!==r.page)sidStorageError();
      const samples=JSON.parse(r.payload);
      if(!Array.isArray(samples)||!samples.length)sidStorageError();
      for(const day of samples)s.items.push(day);
      s.hashes.push(r.hash);
    }
  }
  await Promise.all(segments.map(async({stage,ref,items,hashes})=>{
    if(items.length!==ref.count||hashes.length!==ref.pages||await sidHash(hashes.join(''))!==ref.hash)sidStorageError();
    stage.sidDaily=items;
  }));
  return rows;
}

// The caller puts all statements in the same revision-guarded batch as the
// corresponding demand records. Unchanged pages survive ordinary title edits.
export function sidPageStatements(db,company,changes,pages,{guardSql,guardArgs}){
  const scope=company||'default',batch=[],latest=[];
  for(const {c,k,v} of changes){
    if(c!=='demands'||!v)continue; // record deletions cascade via migration triggers
    latest.push([k,[...(v.segmentHistory||[]),v].map(stage=>stage?.sidDaily?.pages||0)]);
  }
  if(!latest.length)return [];
  batch.push(db.prepare(`DELETE FROM workspace_sid_pages WHERE company_id=?
    AND demand_id IN (SELECT value->>0 FROM json_each(?))
    AND page>=coalesce((SELECT json_extract(value,'$[1]['||(segment-1)||']') FROM json_each(?) WHERE value->>0=demand_id),0)
    AND EXISTS(${guardSql})`).bind(scope,JSON.stringify(latest),JSON.stringify(latest),...guardArgs));
  let part=[],bytes=0;
  function flushPages(){
    if(!part.length)return;
    batch.push(db.prepare(`INSERT INTO workspace_sid_pages(company_id,demand_id,segment,page,hash,payload)
      SELECT ?,value->>'$.demand',value->>'$.segment',value->>'$.page',value->>'$.hash',value->>'$.payload'
      FROM json_each(?) WHERE EXISTS(${guardSql})
      ON CONFLICT(company_id,demand_id,segment,page) DO UPDATE SET hash=excluded.hash,payload=excluded.payload
      WHERE workspace_sid_pages.hash<>excluded.hash OR workspace_sid_pages.payload<>excluded.payload`)
      .bind(scope,JSON.stringify(part),...guardArgs));
    part=[];bytes=0;
  }
  for(const page of pages){
    const len=sidEncoder.encode(JSON.stringify(page)).length;
    if(bytes+len>850000)flushPages();
    part.push(page);bytes+=len+1;
  }
  flushPages();
  return batch;
}

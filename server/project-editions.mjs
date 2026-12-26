import {visibilityPrincipal} from './visibility.mjs';

const editionKey=value=>typeof value==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(value)&&value!=='new';
// Accept only pointers to an exact stored edition. Never trust a caller's
// title, date, content or claim to have read the document.
const editionInsert=`INSERT INTO project_editions(company,demand,document,revision,payload,reason,actor,at,nonce)
  SELECT ?,v.project,ref.value->>1,ref.value->>2,
    CASE WHEN entry.value->>'$.version'=(ref.value->>2) THEN json_remove(entry.value,'$.previous','$.archived')
      ELSE json_set(entry.value->'$.previous','$.id',ref.value->>1) END,?,?,?,?
  FROM json_each(?) ref JOIN focus v ON v.project=ref.value->>0
    JOIN json_each(v.data,'$.projectDocs') entry ON entry.value->>'$.id'=ref.value->>1
  WHERE (ref.value->>2) IN (entry.value->>'$.version',entry.value->>'$.previous.version')
  ON CONFLICT(company,demand,document,revision) DO NOTHING`;

export function editionReferences(changes){
  const references=new Map();
  function remember(project,id,version){
    if(!editionKey(id)||!Number.isSafeInteger(version)||version<1||!Number.isSafeInteger(+project)||+project<=0)return;
    const pointer=[String(project),id,version];
    references.set(JSON.stringify(pointer),pointer);
  }
  for(const {c,k,v} of changes){
    if(!v)continue;
    if(c==='feedback'&&v.sourceDoc)remember(v.demandId,v.sourceDoc.id,v.sourceDoc.version);
    if(c==='demands'&&v.visibility!=='private')for(const d of v.projectDocs||[]){
      for(const link of globalThis.ProjectDocs.localLinks(d.body)){
        const parts=/^#projects\/(\d+)\/docs\/([\w-]+)\/v([1-9]\d*)$/.exec(link);
        if(parts&&parts[1]===k)remember(k,parts[2],+parts[3]);
      }
    }
  }
  return [...references.values()];
}
// Executed in the same CAS batch as the note or workspace change. A failed
// save cannot create an edition. Old unretained versions are never invented.
export function referencedEditions(db,company,actor,refs,guard){
  const principal=visibilityPrincipal(actor);
  if(!principal||!actor?.managementRole||actor.historyPolicy?.documents===false||!refs.length)return [];
  const scoped=company!=='default',result=[];
  const focus=`WITH focus AS NOT MATERIALIZED (SELECT d.record_id project,d.payload data
    FROM ${scoped?'company_records':'workspace_records'} d WHERE ${scoped?'d.company_id=? AND ':''}d.collection='demands'
      AND coalesce(d.payload->>'$.visibility','')<>'private'
      AND NOT EXISTS(SELECT 1 FROM demand_visibility a WHERE a.company_id=? AND a.demand_id=CAST(d.record_id AS INTEGER) AND a.is_private=1)
      AND EXISTS (${guard.guardSql}))`;
  for(let i=0;i<refs.length;i+=500){
    result.push(db.prepare(focus+' '+editionInsert).bind(...(scoped?[company]:[]),company,...guard.guardArgs,
      company,'reference',principal,new Date().toISOString(),crypto.randomUUID(),JSON.stringify(refs.slice(i,i+500))));
  }
  return result;
}

export async function editionView(ctx){
  const {company,id,principal,policy,qs,input,only,positive,invalid,fail,conflict,missing,at,nonce,sql,all,change}=ctx;
  const doc=qs.get('doc'),rev=qs.get('revision'),before=qs.get('before');
  if(!policy.documents){
    if(input||rev)fail(403,'当前空间未启用版本留存。');
    return {enabled:false,items:[]};
  }
  const pieces=`FROM project_editions e JOIN focus d ON e.demand=d.project
    WHERE e.company=? AND e.document=? AND EXISTS(SELECT 1 FROM json_each(d.data,'$.projectDocs') x WHERE x.value->>'$.id'=e.document)`;
  if(qs.has('match')&&!input){
    only(['match']);
    const list=qs.get('match').split(',');
    if(list.length>30||list.some(k=>{
      const [name,num,...other]=k.split('.');
      return other.length||!editionKey(name)||!positive(num);
    }))invalid();
    const items=await all(`SELECT e.document||'.'||e.revision matched FROM project_editions e JOIN focus d ON e.demand=d.project
      JOIN json_each(?) k ON e.document=substr(k.value,1,instr(k.value,'.')-1)
        AND e.revision=CAST(substr(k.value,instr(k.value,'.')+1) AS INTEGER) WHERE e.company=?`,[JSON.stringify(list),company]);
    return {enabled:true,items:items.map(n=>n.matched)};
  }
  if(!editionKey(doc))invalid();
  if(input){
    only(['doc'],['revision']);
    if(!Number.isSafeInteger(input.revision)||input.revision<1)invalid();
    const saved=await change(sql(editionInsert,[company,'pinned',principal,at,nonce,JSON.stringify([[id,doc,input.revision]])]),
      '固定文档版本 · v'+input.revision,'SELECT 1 FROM project_editions WHERE company=? AND demand=? AND document=? AND revision=? AND nonce=?',
      [company,id,doc,input.revision,nonce]);
    if(!saved&&!(await all('SELECT 1 '+pieces+' AND e.revision=?',[company,doc,input.revision])).length)conflict();
    return {enabled:true,pinned:input.revision,replayed:!saved};
  }
  only(['doc','revision','before']);
  if(rev!==null){
    if(before!==null||!positive(rev))invalid();
    const [saved]=await all('SELECT e.payload,e.reason,e.at '+pieces+' AND e.revision=?',[company,doc,Number(rev)]);
    if(!saved)missing();
    return {enabled:true,edition:JSON.parse(saved.payload),reason:saved.reason,at:saved.at};
  }
  if(before!==null&&!positive(before))invalid();
  const rows=await all('SELECT e.revision,e.reason,e.at '+pieces+' AND e.revision<? ORDER BY e.revision DESC LIMIT 21',
    [company,doc,before===null?Number.MAX_SAFE_INTEGER:Number(before)]);
  return {enabled:true,items:rows.slice(0,20),next:rows.length>20?rows[19].revision:null};
}

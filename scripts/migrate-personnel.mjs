// Operate on the upgraded SQLite schema, one company and one transaction at a time.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {assignmentDirectory} from '../server/team-access.mjs';

const [company,mappingFile,mode,...extra]=process.argv.slice(2);
if(!company||!mappingFile||!process.env.DATA_DIR||(mode&&mode!=='--apply')||extra.length)
  throw Error('用法：DATA_DIR=数据目录 node scripts/migrate-personnel.mjs 公司ID 映射.json [--apply]');
const map=JSON.parse(readFileSync(mappingFile,'utf8'));
if(!map||typeof map!=='object'||Array.isArray(map))throw Error('映射格式为 {"历史姓名":"有效账号ID"}');
const db=new DatabaseSync(resolve(process.env.DATA_DIR,'flowdesk.sqlite'),{readOnly:!mode});
try{
  db.exec(mode?'BEGIN IMMEDIATE':'BEGIN');
  const scoped=company!=='default',scope=scoped?[company]:[];
  const profile=db.prepare(scoped?'SELECT revision FROM company_profiles WHERE id=?':'SELECT coalesce((SELECT revision FROM workspace_head WHERE id=1),0) revision').get(...scope);
  if(!profile)throw Error('公司空间不存在');
  const adapter={prepare:sql=>({bind:(...args)=>({all:()=>({results:db.prepare(sql).all(...args)})})})};
  const {people}=await assignmentDirectory(adapter,company,process.env,{issuer:'company-sso'});
  const ids=new Set(people.map(p=>p.id));
  for(const [label,id] of Object.entries(map))if(!label.trim()||!ids.has(id)||ids.has(label)&&label!==id)
    throw Error('映射目标须为本公司在册有效账号，已有账号不能重映射：'+label);
  const table=scoped?'company_records':'workspace_records',where=(scoped?'company_id=? AND ':'')+"collection='demands'";
  const nextRevision=profile.revision+1,requestId=crypto.randomUUID(),unmatched=new Map();
  const mapPeople=(values,id,field)=>[...new Set(values.flatMap(v=>ids.has(v)?[v]:v.split('、')).map(v=>v.trim()).filter(Boolean).map(value=>{
    if(ids.has(value))return value;
    if(Object.hasOwn(map,value))return map[value];
    if(!unmatched.has(value))unmatched.set(value,[]);
    unmatched.get(value).push({id,field});return value;
  }))];
  let changed=0;
  const events=[];
  const rows=db.prepare('SELECT record_id,payload FROM '+table+' WHERE '+where).all(...scope);
  for(const {record_id,payload} of rows){
    const row=JSON.parse(payload),owners=mapPeople(row.owners?.length?row.owners:[row.owner||''],row.id,'owners');
    const engineers=mapPeople(row.engineers||[],row.id,'engineers');
    const next={...row,owners,owner:owners.join('、'),engineers};
    if(JSON.stringify(next)===payload||JSON.stringify(next)===JSON.stringify(row))continue;
    changed++;
    if(!mode)continue;
    events.push({id:row.id,action:'save'});
    db.prepare('UPDATE '+table+' SET payload=?,record_version=? WHERE '+where+' AND record_id=?').run(JSON.stringify(next),'r'+nextRevision,...scope,record_id);
    db.prepare("INSERT INTO audit_events(company_id,demand_id,action,at,actor_kind,actor_id,actor_label,request_id,detail) VALUES(?,?,'demand.edit',?,'service','deployment-cli','历史人员迁移',?,?)")
      .run(company,row.id,new Date().toISOString(),requestId,JSON.stringify({changes:['owner','engineers'].map(field=>({field,label:field,before:JSON.stringify(row[field]??''),after:JSON.stringify(next[field])}))}));
  }
  if(mode&&changed){
    db.prepare("INSERT INTO demand_change_feed VALUES(?,?,'edit',?)").run(company,nextRevision,JSON.stringify(events));
    if(scoped)db.prepare('UPDATE company_profiles SET revision=?,token=? WHERE id=?').run(nextRevision,requestId,company);
    else db.prepare('INSERT OR REPLACE INTO workspace_head VALUES(1,?,?)').run(nextRevision,requestId);
  }
  db.exec('COMMIT');
  console.log(JSON.stringify({company,applied:!!mode,scanned:rows.length,changed,unmatched:Object.fromEntries(unmatched)},null,2));
}finally{db.close();}

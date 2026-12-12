import {hydrateSidDaily} from './sid-storage.mjs';
// Principals originate in the verified session, never in a demand or its owner display name.
export function visibilityPrincipal(actor){
  return actor?.issuer&&actor?.subject&&actor.kind!=='service'?JSON.stringify([actor.issuer,actor.subject]):'';
}
export function demandRef(collection,row){
  if(collection==='demands')return row.id;
  if(collection==='feedback'||collection==='assistantItems')return row.demandId;
  return null;
}
function privacyDenied(){throw Object.assign(Error('当前账号无权操作这条需求或关联记录'),{status:403});}

function validateAssignment(c,next,previous,available){
  if(!next||!available)return;
  const check=(values,existing)=>{
    if(!Array.isArray(values))throw Object.assign(Error('人员名单格式无效'),{status:400});
    for(const value of values){
      if(!available.has(value)&&!existing.includes(value))
        throw Object.assign(Error('只能分配当前公司已登记的有效成员，请刷新名册后重新选择。'),{status:400});
    }
  };
  const owners=r=>r?.owners?.length?r.owners:(r?.owner||'').split('、').map(id=>id.trim()).filter(Boolean);
  if(c==='demands'){
    const before=owners(previous),after=owners(next);
    check(after,before);
    const existing=new Map((previous?.reportReferences||[]).map(r=>[r.id,r.owner]));
    const former=new Set([...before,...(previous?.engineers||[])]),current=new Set([...after,...(next.engineers||[])]);
    const incoming=new Map((next.reportReferences||[]).map(r=>[r.id,r]));
    const open=r=>r.action&&(r.state||(r.result?'done':'open'))!=='done';
    for(const ref of previous?.reportReferences||[]){
      if(!open(ref)||!former.has(ref.owner)||current.has(ref.owner))continue;
      const replacement=incoming.get(ref.id);
      if(!replacement?.action||open(replacement)&&!current.has(replacement.owner))
        throw Object.assign(Error('请先将离开项目成员的待复查事项交给现有参与人'),{status:400});
    }
    for(const ref of next.reportReferences||[]){
      if(!ref.owner)continue;
      check([ref.owner],[existing.get(ref.id)]);
      if(existing.get(ref.id)!==ref.owner&&!after.includes(ref.owner)&&!(next.engineers||[]).includes(ref.owner))
        throw Object.assign(Error('复查只能分配给已登记的项目参与人'),{status:400});
    }

    check(next.engineers||[],previous?.engineers||[]);
  }else if(next.owner){
    check([next.owner],previous?.owner?[previous.owner]:[]);
  }
}
export async function privateAccessPlan(db,company,changes,actor){
  const scoped=changes.filter(x=>['demands','feedback','assistantItems'].includes(x.c));
  if(!scoped.length)return [];
  const scope=company||'default',principal=visibilityPrincipal(actor);
  const {results}=await db.prepare('SELECT demand_id,principal,is_private,titles FROM demand_visibility WHERE company_id=?').bind(scope).all();
  const acls=new Map(results.map(row=>[row.demand_id,row]));
  const hidden=id=>{const a=acls.get(id);return a?.is_private&&a.principal!==principal;};
  const edits=[];
  const table=company?'company_records':'workspace_records',where=company?'company_id=? AND ':'';
  for(let n=0;n<scoped.length;n+=150){
    const part=scoped.slice(n,n+150);
    const policy=actor?.demandPolicy;
    const priorPayload=policy?.needsPrevious?"CASE WHEN collection='demands' THEN payload END AS previous,":'';
    const {results:old}=await db.prepare(`SELECT collection,record_id,${priorPayload}json_extract(payload,'$.owner') owner,json_extract(payload,'$.owners') owners,
      json_extract(payload,'$.reportReferences') refs,json_extract(payload,'$.engineers') engineers,json_extract(payload,'$.title') title,CASE WHEN collection='demands' THEN CAST(record_id AS INTEGER)
      ELSE json_extract(payload,'$.demandId') END AS ref FROM ${table} WHERE ${where}(collection,record_id) IN
      (SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?))`)
      .bind(...(company?[company]:[]),JSON.stringify(part.map(x=>[x.c,x.k]))).all();
    if(policy?.needsPrevious){
      const rows=[];
      for(const item of old){
        if(hidden(item.ref))privacyDenied();
        if(item.previous){
          item.previous=JSON.parse(item.previous);
          rows.push(item.previous);
        }
      }
      await hydrateSidDaily(db,company,rows);
    }
    const prior=new Map(old.map(r=>[r.collection+'/'+r.record_id,r]));
    for(const {c,k,v} of part){
      const key=c+'/'+k;
      if(hidden(prior.get(key)?.ref)||hidden(c==='demands'?Number(k):v?.demandId))privacyDenied();
      const old=prior.get(key);
      validateAssignment(c,v,old?{reportReferences:JSON.parse(old.refs),owner:old.owner,owners:JSON.parse(old.owners),engineers:JSON.parse(old.engineers)}:null,actor?.assignmentRoster);
      if(c!=='demands')continue;
      if(!v){
        if(policy&&old){
          const removed=await policy.validate(actor,policy.needsPrevious?old.previous:{id:Number(k)},null,actor.policyDeadline);
          if(actor.policyFields)for(const field of removed)actor.policyFields.add(field);
        }
        continue;
      }
      const acl=acls.get(v.id);
      if(acl?.is_private&&v.visibility===undefined)v.visibility='private';
      const priv=v.visibility==='private';
      if(priv!==Boolean(acl?.is_private)&&(!principal||(acl?acl.principal!==principal:prior.has(key)&&!(actor?.owner||actor?.managementRole))))privacyDenied();
      if(acl&&!prior.has(key)&&acl.principal!==principal)privacyDenied();
      if(policy){
        const previous=old?(policy.needsPrevious?old.previous:{owner:old.owner,owners:JSON.parse(old.owners),engineers:JSON.parse(old.engineers)}):null;
        const fields=await policy.validate(actor,previous,v,actor.policyDeadline);
        if(actor.policyFields)for(const field of fields)actor.policyFields.add(field);
      }
      const previousTitle=prior.get(key)?.title;
      if(principal&&(!acl&&!prior.has(key)||priv!==Boolean(acl?.is_private)||priv&&v.title!==previousTitle)){
        const titles=new Set(acl?JSON.parse(acl.titles):[]);
        if(priv){if(previousTitle)titles.add(previousTitle);titles.add(v.title);}
        edits.push([v.id,principal,Number(priv),[...titles]]);
      }
    }
  }
  return edits;
}
export function privacyStatements(db,company,edits,guard){
  if(!edits.length)return [];
  const statements=[];
  for(let i=0;i<edits.length;i+=250){
    statements.push(db.prepare(`INSERT INTO demand_visibility(company_id,demand_id,principal,is_private,titles)
      SELECT ?,json_extract(value,'$[0]'),json_extract(value,'$[1]'),json_extract(value,'$[2]'),json_extract(value,'$[3]') FROM json_each(?)
      WHERE EXISTS (${guard.guardSql}) ON CONFLICT(company_id,demand_id) DO UPDATE SET is_private=excluded.is_private,titles=excluded.titles`)
      .bind(company||'default',JSON.stringify(edits.slice(i,i+250)),...guard.guardArgs));
  }
  return statements;
}
// ACL rows and business records must come from the same SQLite snapshot.
export function projectVisibleRecords(results,collections,actor){
  const principal=visibilityPrincipal(actor),acl=new Map(),editableIds=[];
  const records=Object.fromEntries(collections.map(c=>[c,[]]));
  const demandVersions={};
  const hiddenIds=new Set(),hiddenTitles=new Set();
  let nextId=1001;
  for(const row of results)if(row.collection==='__visibility'){
    const rule=JSON.parse(row.payload);acl.set(rule.id,rule);nextId=Math.max(nextId,rule.id+1);
    if(rule.priv&&rule.who!==principal){
      hiddenIds.add(rule.id);for(const title of rule.titles)hiddenTitles.add(title);
    }
  }
  if(hiddenIds.size)for(const row of results)if(row.collection==='demands'){
    const demand=JSON.parse(row.payload);
    if(hiddenIds.has(demand.id))hiddenTitles.add(demand.title);
  }
  for(const row of results){
    if(!row.collection||row.collection==='__visibility'||row.collection==='assistantItems'&&actor?.workAssistant===false)continue;
    const value=JSON.parse(row.payload),ref=demandRef(row.collection,value),rule=acl.get(ref);
    if(rule?.priv&&rule.who!==principal)continue;
    if(row.collection==='reportHistory'&&hiddenIds.size){
      if(value.demandIds?.some(id=>hiddenIds.has(id)))continue;
      if([...value.markdown.matchAll(/\bAD-(\d+)/g)].some(match=>hiddenIds.has(Number(match[1]))))continue;
      // Older standup snapshots stored headings, without stable demand IDs.
      if(!value.demandIds&&value.markdown.split('\n').some(line=>
        line.startsWith('## ')&&[...hiddenTitles].some(title=>line.slice(3)===title||line.slice(3).startsWith(title+' · '))))continue;
    }
    if(row.collection==='demands'){
      if(value.visibility==='private'&&(!rule?.priv||rule.who!==principal))continue;
      demandVersions[value.id]=row.record_version;
      nextId=Math.max(nextId,value.id+1);
      if(principal&&(rule?rule.who===principal:actor.owner||actor.managementRole))editableIds.push(value.id);
    }
    records[row.collection].push(value);
  }
  return {records,access:{demandVersions,demandPrivacy:{enabled:!!principal,editableIds,nextId}}};
}

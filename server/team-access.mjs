import '../dist/team-policy.js';
const team=globalThis.FlowTeam;
const memberIssuer=verified=>verified.issuer==='local'?'company-sso':verified.issuer;
function bootstrapMembers(env){
  const values=JSON.parse(env.FLOWDESK_MEMBERS||'[]');
  if(!Array.isArray(values))throw Error('Invalid membership configuration');
  return values;
}
function initialTeam(company,issuer,legacy){
  const config=team.defaults();
  legacy.forEach((e,index)=>{
    if(!e||e.companyId!==company||!['engineer','executive'].includes(e.role)||!e.subject||e.revokedAt!=null)return;
    const lines=Array.isArray(e.workstreams)?e.workstreams:[];
    config.members.push({id:'legacy-'+index,issuer,subject:e.subject,displayName:e.displayName||'',roleId:e.role,
      demandIds:e.role==='engineer'&&Array.isArray(e.demandIds)?e.demandIds:[],demandWorkstreams:e.role==='engineer'?lines:null,
      revenueScopes:e.role==='executive'?lines:[],expiresAt:e.expiresAt??null});
  });
  return config;
}
export async function assignmentDirectory(db,company,env,verified){
  const {results:[saved]}=await db.prepare('SELECT revision,config FROM company_access_configs WHERE company_id=?').bind(company).all();
  const issuer=memberIssuer(verified);
  const config=saved?JSON.parse(saved.config):initialTeam(company,issuer,bootstrapMembers(env));
  return directoryFromConfig(config,issuer,saved?.revision||0,env.companyPolicies?.get(company));
}
function directoryFromConfig(config,issuer,revision,policy){
  const now=Date.now(),people=new Map();
  let expiresAt=null;
  for(const m of config.members){
    if(m.issuer!==issuer||!config.roles.some(r=>r.id===m.roleId))continue;
    if(m.expiresAt!=null){
      const expiry=Date.parse(m.expiresAt);
      if(!(expiry>now))continue;
      expiresAt=expiresAt===null?expiry:Math.min(expiresAt,expiry);
    }
    const existing=people.get(m.subject),until=m.expiresAt?Date.parse(m.expiresAt):null;
    if(!existing||existing.until!==null&&(until===null||until>existing.until))
      people.set(m.subject,{id:m.subject,label:m.displayName||m.subject,until});
  }
  const active=[...people.values()];
  return {people:policy?active.map(policy.decorate):active,revision,expiresAt};
}
export async function accountGrants(db,env,verified){
  const legacy=bootstrapMembers(env),issuer=verified.issuer,subject=verified.subject,now=Date.now();
  // Once a company's rules are saved, its environment bootstrap can no longer revive a revoked grant.
  const {results}=await db.prepare(`SELECT company_id,revision,m.value member,r.value role FROM company_access_configs c
    LEFT JOIN json_each(c.config,'$.members') m ON json_extract(m.value,'$.issuer')=? AND json_extract(m.value,'$.subject')=?
    LEFT JOIN json_each(c.config,'$.roles') r ON json_extract(r.value,'$.id')=json_extract(m.value,'$.roleId')`).bind(issuer,subject).all();
  const stored=new Set(results.map(r=>r.company_id)),entries=[];
  const add=(company,member,role,revision=0)=>{
    if(role&&(member.expiresAt==null||Date.parse(member.expiresAt)>now))
      entries.push({...member,companyId:company,roleName:role.name,permissions:role.permissions,accessRevision:revision});
  };
  for(const r of results)if(r.member&&r.role)add(r.company_id,JSON.parse(r.member),JSON.parse(r.role),r.revision);
  for(const company of new Set(legacy.filter(e=>e?.subject===subject&&!stored.has(e.companyId)).map(e=>e.companyId))){
    const cfg=initialTeam(company,issuer,legacy);
    for(const m of cfg.members)if(m.subject===subject)add(company,m,cfg.roles.find(r=>r.id===m.roleId));
  }
  return entries;
}
// Both interactive reads and background reviews need the same management
// role, company revision and expiration check. Identity verification is separate.
export function companyManager(verified,entries,companyId){
  const roleFor=id=>verified.owner?team.superRole:[team.superRole,team.adminRole].find(role=>entries.some(e=>e.companyId===id&&e.roleId===role));
  const managementRole=roleFor(companyId),workAssistant=managementRole===team.superRole;
  const matching=entries.filter(e=>e.companyId===companyId&&e.roleId===managementRole);
  const entitlement=matching.length?{revision:matching[0].accessRevision,expiresAt:matching.some(e=>e.expiresAt==null)?null:Math.max(...matching.map(e=>Date.parse(e.expiresAt)))}:null;
  const manager={...verified,managementRole,workAssistant,entitlement};
  return {manager,roleFor};
}
export async function teamAccessApi(request,db,env,company,verified){
  const response=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
  if(!verified?.owner&&!team.isSystem(verified?.managementRole))return response({error:'仅管理员可管理成员与角色'},403);
  const editorAccess=verified.demandPolicy?{canEditDemandPersonnel:verified.demandPolicy.canEditPersonnel(verified)}:{};
  const canGrantSuper=!!verified.owner||verified.managementRole===team.superRole;
  if(company!=='default'&&!(await db.prepare('SELECT id FROM company_profiles WHERE id=?').bind(company).all()).results.length)return response({error:'公司空间不存在'},404);
  const issuer=memberIssuer(verified);
  const {results:[saved]}=await db.prepare('SELECT revision,config FROM company_access_configs WHERE company_id=?').bind(company).all();
  const config=saved?team.normalize(JSON.parse(saved.config)):initialTeam(company,issuer,bootstrapMembers(env)),revision=saved?.revision||0;
  if(!verified.owner&&(verified.entitlement.revision!==revision||verified.entitlement.expiresAt!==null&&verified.entitlement.expiresAt<=Date.now()))return response({error:'授权已更新，请重新载入'},403);
  if(request.method==='GET'){
    const {people:assignmentPeople}=directoryFromConfig(config,issuer,revision,verified.demandPolicy);
    if(new URL(request.url).searchParams.get('view')==='assignment')return response({...editorAccess,assignmentRevision:revision,assignmentPeople});
    return response({...editorAccess,config,revision,issuer,canGrantSuper,login:verified.issuer,assignmentPeople});
  }
  if(request.method!=='POST')return response({error:'请求方法无效'},405);
  if(request.headers.get('sec-fetch-site')==='cross-site')return response({error:'请在本站操作'},403);
  if(!request.headers.get('content-type')?.startsWith('application/json'))return response({error:'请提交 JSON'},415);
  const raw=await request.text();
  if(new TextEncoder().encode(raw).length>250000)return response({error:'单次授权过大'},413);
  let body;
  try{body=JSON.parse(raw);}catch{return response({error:'无效的请求'},400);}
  if(!body?.operation||typeof body.operation!=='object')return response({error:'缺少授权操作'},400);
  if(body.revision!==revision)return response({error:'其他页面已更新授权，请重新载入'},409);
  const op=body.operation;
  const next=team.apply(config,op,issuer,canGrantSuper),token=crypto.randomUUID();
  const payload=JSON.stringify(next);
  if(new TextEncoder().encode(payload).length>900000)return response({error:'该公司的授权配置超过存储上限'},413);
  const entity=op.type.endsWith('Role')?'roles':'members';
  const detail=JSON.stringify({before:config[entity].find(e=>e.id===op.id)||null,after:next[entity].find(e=>e.id===op.id)||null});
  const [write]=await db.batch([
    db.prepare(`INSERT INTO company_access_configs(company_id,revision,token,config) VALUES(?,?,?,?)
      ON CONFLICT(company_id) DO UPDATE SET revision=excluded.revision,token=excluded.token,config=excluded.config
      WHERE company_access_configs.revision=?`).bind(company,revision+1,token,payload,revision),
    db.prepare(`INSERT INTO company_access_changes(company_id,revision,changed_at,actor,action,target,detail)
      SELECT company_id,revision,?,?,?,?,? FROM company_access_configs WHERE company_id=? AND token=?`)
      .bind(new Date().toISOString(),JSON.stringify([verified.issuer,verified.subject]),op.type,op.id,detail,company,token)
  ]);
  if(!write.meta.changes)return response({error:'授权已更新，请重新载入'},409);
  return response({...editorAccess,config:next,revision:revision+1,issuer,canGrantSuper,login:verified.issuer,assignmentPeople:directoryFromConfig(next,issuer,revision+1,verified.demandPolicy).people});
}

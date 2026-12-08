// Optional, trusted deployment code. Loaded once, only by the self-hosted server.
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {readFile} from 'node:fs/promises';
import {isAbsolute,extname} from 'node:path';
import {pathToFileURL} from 'node:url';

const fields=['owners','engineers'];
const hooks=['beforeSaveDemand','onValidatePersonnel','afterSaveDemand','beforeDeleteDemand'];
function keys(value,allowed,where){
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!allowed.includes(key)))
    throw Error('公司策略格式无效：'+where);
}
function actorSummary(actor){
  return {issuer:actor.issuer,subject:actor.subject,kind:actor.kind||'user',managementRole:actor.managementRole||null};
}
// Validation runs before CAS. Give I/O hooks a deadline without holding the write transaction.
async function callPolicyHook(fn,context,limit=3000){
  if(limit<=0)throw Error('policy batch timeout');
  const controller=new AbortController();
  let timer;
  try{
    const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('policy timeout'));},Math.min(3000,limit));});
    return await Promise.race([deadline,fn({...context,signal:controller.signal})]);
  }finally{clearTimeout(timer);}
}
function logFailure(name,ctx,error){
  console.error(JSON.stringify({event:'company.policy.failure',hook:name,companyId:ctx.companyId,
    demandId:ctx.demand?.id??ctx.previous?.id,demandIds:ctx.demandIds,revision:ctx.revision,
    error:String(error?.message||error).replace(/[\r\n]/g,' ').slice(0,400)}));
}
async function validateHook(name,fn,context,deadline){
  if(!fn)return;
  let result;
  try{result=await callPolicyHook(fn,structuredClone(context),deadline-Date.now());}
  catch(error){logFailure(name,context,error);throw Object.assign(Error('公司策略执行失败，请联系部署管理员'),{status:503});}
  if(result===undefined||result===true)return;
  if(result===false||typeof result==='string'&&result.trim())
    throw Object.assign(Error(typeof result==='string'?result.slice(0,300):'未通过公司需求规则'),{status:422});
  throw Object.assign(Error('公司策略返回格式无效'),{status:503});
}
function compile(companyId,rule,metadata){
  keys(rule,['personnel','personnelEditors','selfAssignOnCreate','placementPresets',...hooks],companyId);
  for(const name of hooks)if(Object.hasOwn(rule,name)&&typeof rule[name]!=='function')throw Error('公司策略钩子无效：'+name);
  if(rule.selfAssignOnCreate!==undefined&&typeof rule.selfAssignOnCreate!=='boolean')throw Error('selfAssignOnCreate 需要布尔值');
  if(rule.placementPresets!==undefined&&(!Array.isArray(rule.placementPresets)||rule.placementPresets.length>100||rule.placementPresets.some(x=>typeof x!=='string'||!x.trim()||x.length>120)))throw Error('placementPresets 格式无效');
  const editors=rule.personnelEditors;
  if(editors!==undefined&&(!Array.isArray(editors)||editors.some(p=>!p||typeof p.issuer!=='string'||!p.issuer.trim()||typeof p.subject!=='string'||!p.subject.trim())))
    throw Error('personnelEditors 需要包含 issuer 和 subject 的账号列表');
  const canEditPersonnel=actor=>!editors||editors.some(id=>id.issuer===actor.issuer&&id.subject===actor.subject);
  const allow={};
  if(Object.hasOwn(rule,'personnel')){
    keys(rule.personnel,fields,'personnel');
    for(const [field,ids] of Object.entries(rule.personnel)){
      if(!Array.isArray(ids)||ids.some(id=>typeof id!=='string'||!id||id.trim()!==id)||new Set(ids).size!==ids.length)
        throw Error('人员白名单需要不重复的账号 ID：'+field);
      allow[field]=new Set(ids);
    }
  }
  const allowed=(field,id)=>!allow[field]||allow[field].has(id);
  return {
    canEditPersonnel,selfAssignOnCreate:rule.selfAssignOnCreate===true,placementPresets:rule.placementPresets,
    metadata:{...metadata,hooks:hooks.filter(k=>rule[k])},
    needsPrevious:!!(rule.beforeSaveDemand||rule.onValidatePersonnel||rule.beforeDeleteDemand||rule.afterSaveDemand),
    decorate:person=>({...person,assignableAs:fields.filter(field=>allowed(field,person.id))}),
    async validate(actor,previous,next,deadline=Date.now()+10000){
      const operation=actor.operation||'edit';
      const changedFields=[...new Set([...Object.keys(previous||{}),...Object.keys(next||{})])].filter(k=>!isDeepStrictEqual(previous?.[k],next?.[k]));
      const ctx={apiVersion:1,companyId,actor:actorSummary(actor),previous,demand:next,operation,changedFields};
      if(!next){await validateHook('beforeDeleteDemand',rule.beforeDeleteDemand,ctx,deadline);return changedFields;}
      const selection=row=>({owners:row?.owners?.length?row.owners:(row?.owner||'').split('、').map(id=>id.trim()).filter(Boolean),engineers:row?.engineers??[]});
      const before=selection(previous),after=selection(next);
      const changed=fields.some(field=>before[field].length!==after[field].length||after[field].some(id=>!before[field].includes(id)));
      const selfCreate=rule.selfAssignOnCreate&&!previous&&operation==='edit'&&after.owners.length===1&&after.owners[0]===actor.subject&&!after.engineers.length;
      if((changed||!previous&&rule.selfAssignOnCreate)&&!canEditPersonnel(actor)&&!selfCreate)
        throw Object.assign(Error('当前账号没有公司人员分配权限'),{status:403});
      for(const field of fields)for(const id of after[field]){
        if(!before[field].includes(id)&&!allowed(field,id))
          throw Object.assign(Error('该成员不在公司允许分配的'+(field==='owners'?'负责人':'研发')+'名单中'),{status:422});
      }
      if(!previous||changed)
        await validateHook('onValidatePersonnel',rule.onValidatePersonnel,{...ctx,personnel:after},deadline);
      await validateHook('beforeSaveDemand',rule.beforeSaveDemand,ctx,deadline);
      return changedFields;
    },
    afterSave:rule.afterSaveDemand?async(actor,revision,ids,changedFields=[])=>{
      try{await callPolicyHook(rule.afterSaveDemand,{apiVersion:1,companyId,actor:actorSummary(actor),revision,operation:actor.operation||'edit',changedFields,demandIds:[...new Set(ids)]});}
      catch(error){logFailure('afterSaveDemand',{companyId,revision,demandIds:ids},error);}
    }:null
  };
}
export async function loadCompanyPolicies(file){
  if(!file)return new Map();
  if(!isAbsolute(file)||!['.json','.mjs'].includes(extname(file)))throw Error('FLOWDESK_POLICY_FILE 需要 JSON 或 MJS 文件的绝对路径');
  const bytes=await readFile(file);
  const metadata={apiVersion:1,sha256:createHash('sha256').update(bytes).digest('hex'),loadedAt:new Date().toISOString()};
  const policy=extname(file)==='.json'?JSON.parse(bytes.toString('utf8')):(await import(pathToFileURL(file))).default;
  keys(policy,['apiVersion','companies'],'根节点');
  if(policy.apiVersion!==1||!policy.companies||typeof policy.companies!=='object'||Array.isArray(policy.companies))
    throw Error('公司策略需要 apiVersion 1 和 companies 对象');
  return new Map(Object.entries(policy.companies).map(([company,rule])=>[company,compile(company,rule,metadata)]));
}

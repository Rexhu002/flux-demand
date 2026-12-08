// Optional, trusted deployment code. Loaded once, only by the self-hosted server.
import {readFile} from 'node:fs/promises';
import {isAbsolute,extname} from 'node:path';
import {pathToFileURL} from 'node:url';

const fields=['owners','engineers'];
const hooks=['beforeSaveDemand','onValidatePersonnel','afterSaveDemand'];
function keys(value,allowed,where){
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!allowed.includes(key)))
    throw Error('公司策略格式无效：'+where);
}
function actorSummary(actor){
  return {issuer:actor.issuer,subject:actor.subject,kind:actor.kind||'user',managementRole:actor.managementRole||null};
}
// Validation runs before CAS. Give I/O hooks a deadline without holding the write transaction.
async function callPolicyHook(fn,context){
  const controller=new AbortController();
  let timer;
  try{
    const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('policy timeout'));},3000);});
    return await Promise.race([deadline,fn({...context,signal:controller.signal})]);
  }finally{clearTimeout(timer);}
}
async function validateHook(fn,context){
  if(!fn)return;
  let result;
  try{result=await callPolicyHook(fn,structuredClone(context));}
  catch{throw Object.assign(Error('公司策略执行失败，请联系部署管理员'),{status:503});}
  if(result===undefined||result===true)return;
  if(result===false||typeof result==='string'&&result.trim())
    throw Object.assign(Error(typeof result==='string'?result.slice(0,300):'未通过公司需求规则'),{status:422});
  throw Object.assign(Error('公司策略返回格式无效'),{status:503});
}
function compile(companyId,rule){
  keys(rule,['personnel','personnelEditors',...hooks],companyId);
  for(const name of hooks)if(Object.hasOwn(rule,name)&&typeof rule[name]!=='function')throw Error('公司策略钩子无效：'+name);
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
    canEditPersonnel,
    needsPrevious:!!(rule.beforeSaveDemand||rule.onValidatePersonnel),
    decorate:person=>({...person,assignableAs:fields.filter(field=>allowed(field,person.id))}),
    async validate(actor,previous,next){
      const selection=row=>({owners:row?.owners??(row?.owner?[row.owner]:[]),engineers:row?.engineers??[]});
      const before=selection(previous),after=selection(next);
      const changed=fields.some(field=>before[field].length!==after[field].length||after[field].some(id=>!before[field].includes(id)));
      if(changed&&!canEditPersonnel(actor))
        throw Object.assign(Error('当前账号没有公司人员分配权限'),{status:403});
      for(const field of fields)for(const id of after[field]){
        if(!before[field].includes(id)&&!allowed(field,id))
          throw Object.assign(Error('该成员不在公司允许分配的'+(field==='owners'?'负责人':'研发')+'名单中'),{status:422});
      }
      const ctx={apiVersion:1,companyId,actor:actorSummary(actor),previous,demand:next};
      if(!previous||changed)
        await validateHook(rule.onValidatePersonnel,{...ctx,personnel:after});
      await validateHook(rule.beforeSaveDemand,ctx);
    },
    afterSave:rule.afterSaveDemand?async(actor,revision,ids)=>{
      try{await callPolicyHook(rule.afterSaveDemand,{apiVersion:1,companyId,actor:actorSummary(actor),revision,demandIds:[...new Set(ids)]});}
      catch{console.error('Company afterSaveDemand failed',companyId,revision);}
    }:null
  };
}
export async function loadCompanyPolicies(file){
  if(!file)return new Map();
  if(!isAbsolute(file)||!['.json','.mjs'].includes(extname(file)))throw Error('FLOWDESK_POLICY_FILE 需要 JSON 或 MJS 文件的绝对路径');
  const policy=extname(file)==='.json'?JSON.parse(await readFile(file,'utf8')):(await import(pathToFileURL(file))).default;
  keys(policy,['apiVersion','companies'],'根节点');
  if(policy.apiVersion!==1||!policy.companies||typeof policy.companies!=='object'||Array.isArray(policy.companies))
    throw Error('公司策略需要 apiVersion 1 和 companies 对象');
  return new Map(Object.entries(policy.companies).map(([company,rule])=>[company,compile(company,rule)]));
}

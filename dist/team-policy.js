'use strict';

(() => {
  const permissions={
    'demand.read':'查看指派需求、PRD 和操作记录',
    'delivery.progress.update':'修改指派需求的研发排期',
    'revenue.summary.read':'查看指定业务范围的收入汇总'
  };
  const superRole='system:super',adminRole='system:admin';
  const systemRoles=[
    {id:superRole,name:'超级管理员',description:'管理本公司全部业务、成员授权、工作助理和版本更新。',permissions:[]},
    {id:adminRole,name:'管理员',description:'管理本公司业务、配置和成员授权。工作助理、版本更新和超级管理员授权仅对超级管理员开放。',permissions:[]}
  ];
  const isSystem=id=>id===superRole||id===adminRole;
  const normalize=config=>({...config,roles:[...config.roles.filter(r=>!isSystem(r.id)),...systemRoles]});
  const defaults=()=>normalize({roles:[
    {id:'engineer',name:'研发',permissions:['demand.read','delivery.progress.update']},
    {id:'executive',name:'业务负责人',permissions:['revenue.summary.read']},
    {id:'observer',name:'需求观察者',permissions:['demand.read']}
  ],members:[]});
  function reject(message){throw Object.assign(Error(message),{status:400});}
  function field(value,max,required=true){
    if(typeof value!=='string'||value.length>max||required&&!value.trim())reject('请检查必填项或字段长度');
    return value.trim();
  }
  function list(value,check){
    if(!Array.isArray(value)||value.length>2000||!value.every(check))reject('授权范围无效');
    return [...new Set(value)];
  }
  function apply(config,operation,issuer,canGrantSuper=false){
    const {type,id}=operation;
    if(isSystem(id))reject('系统角色的权限固定');
    if(typeof id!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/.test(id))reject('编号无效');
    let {roles,members}=config;
    const role=roles.find(r=>r.id===id),member=members.find(m=>m.id===id);
    if(!canGrantSuper&&(type==='saveMember'&&operation.roleId===superRole||['saveMember','removeMember'].includes(type)&&member?.roleId===superRole))
      throw Object.assign(Error('仅超级管理员可调整超级管理员授权'),{status:403});
    if(type==='saveRole'){
      const name=field(operation.name,60);
      const selected=list(operation.permissions,k=>typeof k==='string'&&Object.hasOwn(permissions,k));
      if(!selected.length||selected.includes('delivery.progress.update')&&!selected.includes('demand.read'))reject('修改排期需同时允许查看需求');
      if(roles.some(r=>r.id!==id&&r.name===name))reject('角色名已存在');
      const next={id,name,permissions:selected};
      roles=role?roles.map(r=>r.id===id?next:r):[...roles,next];
    }else if(type==='removeRole'){
      if(!role)reject('角色不存在');
      if(members.some(m=>m.roleId===id))reject('请先调整使用该角色的成员');
      roles=roles.filter(r=>r.id!==id);
    }else if(type==='saveMember'){
      const subject=field(operation.subject,256),displayName=field(operation.displayName,80,false),roleId=operation.roleId;
      const selectedRole=roles.find(r=>r.id===roleId);
      if(!selectedRole)reject('请选择有效的角色');
      if(member&&(member.subject!==subject||member.issuer!==issuer))reject('更换登录账号请另行分配');
      const demandIds=list(operation.demandIds,id=>Number.isSafeInteger(id)&&id>0);
      const revenueScopes=list(operation.revenueScopes,s=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=200);
      if(!isSystem(roleId)&&!(selectedRole.permissions.includes('demand.read')&&demandIds.length||selectedRole.permissions.includes('revenue.summary.read')&&revenueScopes.length))reject('请至少选择一个与角色权限匹配的需求或收入范围');
      const expiry=operation.expiresAt;
      if(expiry!==null&&(typeof expiry!=='string'||!Number.isFinite(Date.parse(expiry))||expiry!==new Date(expiry).toISOString()))reject('有效期无效');
      const next={id,issuer,subject,displayName,roleId,demandIds:selectedRole.permissions.includes('demand.read')?demandIds:[],
        revenueScopes:selectedRole.permissions.includes('revenue.summary.read')?revenueScopes:[],expiresAt:expiry,
        demandWorkstreams:member?.demandWorkstreams??null};
      members=member?members.map(m=>m.id===id?next:m):[...members,next];
    }else if(type==='removeMember'){
      if(!member)reject('授权不存在');
      members=members.filter(m=>m.id!==id);
    }else reject('未知授权操作');
    return {roles,members};
  }
  function allows(entries,companyId,row,permission){
    return entries.some(e=>e.companyId===companyId&&e.permissions.includes(permission)&&
      (permission==='revenue.summary.read'?e.revenueScopes.includes(row.workstreamId||row.scene):
        e.demandIds.includes(row.id)&&(!e.demandWorkstreams||e.demandWorkstreams.includes(row.workstreamId||row.cat))));
  }
  globalThis.FlowTeam={permissions,defaults,apply,allows,superRole,adminRole,isSystem,normalize};
})();

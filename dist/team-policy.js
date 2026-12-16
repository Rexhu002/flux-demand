'use strict';

(() => {
  const permissions={
    'demand.read':'查看指派需求、PRD 和操作记录',
    'delivery.progress.update':'修改指派需求的研发排期',
    'revenue.summary.read':'查看指定业务范围的收入汇总'
  };
  const superRole='system:super',adminRole='system:admin',memberRole='system:member';
  const systemRoles=[
    {id:memberRole,name:'普通成员',description:'只读本人担任负责人或参与研发的需求甘特排期与实验数据，项目范围随人员分配更新。',permissions:[]},
    {id:superRole,name:'超级管理员',description:'管理本公司全部业务、成员授权、工作助理和版本更新。',permissions:[]},
    {id:adminRole,name:'管理员',description:'管理本公司业务、配置和成员授权。工作助理、版本更新和超级管理员授权仅对超级管理员开放。',permissions:[]}
  ];
  const isSystem=id=>id===superRole||id===adminRole;
  const isFixed=id=>isSystem(id)||id===memberRole;
  const normalize=config=>({...config,roles:[...config.roles.filter(r=>!isFixed(r.id)),...systemRoles]});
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
    if(isFixed(id))reject('系统角色的权限固定');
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
      if(members.some(m=>m.id!==id&&m.issuer===issuer&&m.subject===subject&&
        (roleId===memberRole||m.roleId===memberRole)))reject('普通成员须单独授权。请编辑已有授权或先撤销其他授权。');
      const demandIds=list(operation.demandIds,id=>Number.isSafeInteger(id)&&id>0);
      const revenueScopes=list(operation.revenueScopes,s=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=200);
      if(!isFixed(roleId)&&!(selectedRole.permissions.includes('demand.read')&&demandIds.length||selectedRole.permissions.includes('revenue.summary.read')&&revenueScopes.length))reject('请至少选择一个与角色权限匹配的需求或收入范围');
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
  // Only a recognized metric key may leave the company profile or a historical stage.
  function memberMetric(value,companyMetric='cost'){
    const keys=['cost','imp','click','deep','ctr','cvr','cpa'];
    return keys.includes(value)?value:keys.includes(companyMetric)?companyMetric:'cost';
  }
  // Project only the experiment fields used by the read-only reports.
  function memberExperiment(row,companyMetric){
    function pick(value,keys){
      const out={};
      for(const key of keys.split(' ')){
        const v=value?.[key];
        if(v===null||['number','string','boolean'].includes(typeof v))out[key]=v;
        else if(Array.isArray(v)&&v.every(n=>n===null||['number','string'].includes(typeof n)))out[key]=v;
      }
      return out;
    }
    function list(items,keys){return (Array.isArray(items)?items:[]).map(item=>pick(item,keys));}
    function manual(record){
      const out=pick(record,'id name savedAt baseStart baseEnd abStart abEnd controlSids treatmentSids placements mergePlacements');
      if(record?.treatmentGroups)out.treatmentGroups=list(record.treatmentGroups,'name sids merge');
      return out;
    }
    function stage(value){
      const out=pick(value,'number state start closed sid sidStart experimentId primaryMetric unit launchDate expStart expStartMode carryThrough priorSwitchDays expEnd collected placements trackingPlacements mergeTrackingPlacements');
      out.analysisMetric=memberMetric(value?.analysisMetric,companyMetric);
      if(value?.experimentArms?.length)out.experimentArms=list(value.experimentArms,'name role sid share strategy');
      out.partitionDelays=list(value?.partitionDelays,'dt sid');
      out.dailyMeasurements=list(value?.dailyMeasurements,'date updatedAt confirmedAt control treatment unit metric experimentId placement rollupPlacements');
      out.sidDaily=list(value?.sidDaily,'sid date placement updatedAt confirmedAt impressions clicks spend deep assigned assignmentUnit');
      out.metricGroups=(value?.metricGroups||[]).map(g=>({...pick(g,'name custom share controlShare sid controlSid placement change controlStrategy'),
        days:list(g.days,'date values traffic updatedAt confirmedAt')}));
      out.didWindows=list(value?.didWindows,'start baselineEnd intervention end endMode interventionMode baselineScope observationSource metric unit experimentId placements');
      out.manualObservations=(value?.manualObservations||[]).map(manual);
      if(value?.manualWindow)out.manualWindow=manual(value.manualWindow);
      return out;
    }
    return {...stage(row),id:row.id,segmentHistory:(row.segmentHistory||[]).map(stage)};
  }
  globalThis.FlowTeam={memberExperiment,memberMetric,permissions,defaults,apply,allows,superRole,adminRole,memberRole,isSystem,isFixed,normalize};
})();

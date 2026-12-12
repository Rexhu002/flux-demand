'use strict';

let teamPage=null,teamLoadNo=0;
// Team and picker endpoints use different names for the same roster revision.
function syncAssignmentDirectory(state){
  const access=workspaceState?.access,revision=state.assignmentRevision??state.revision;
  if(!access||!Array.isArray(state.assignmentPeople))return;
  if(Number.isSafeInteger(access.assignmentRevision)&&(!Number.isSafeInteger(revision)||revision<access.assignmentRevision))return;
  Object.assign(access,{assignmentPeople:state.assignmentPeople,assignmentRevision:revision,canEditDemandPersonnel:state.canEditDemandPersonnel!==false});
}
function showTeamSnapshot(state,company){
  if(company!==companyId||teamPage?.company===company&&teamPage.revision>state.revision)return;
  syncAssignmentDirectory(state);
  teamPage={...state,company};
  teamRender();
}
function teamPanel(){
  if(!demoMode&&!workspaceState?.access?.manageMembers)return '<p>公司管理员可在正式工作台管理角色与成员。</p><a class="outline" href="?demo=hive#company/access">试用角色与成员分配</a>';
  return '<div id="team-admin" aria-live="polite"><p>正在读取成员授权…</p></div>';
}
function teamDemoKey(){return 'flowdesk-team-demo-v1/'+encodeURIComponent(companyId);}
function teamDemoState(){
  const stored=localStorage.getItem(teamDemoKey());
  const state=stored?JSON.parse(stored):{revision:0,issuer:'demo',login:'demo',config:FlowTeam.defaults()};
  // A saved empty directory is intentional. Only seed a fresh Hive rehearsal.
  if(stored===null&&demoMode&&typeof hiveFixture!=='undefined'&&hiveFixture){
    state.config.members=[...names,...engineeringRoster].map((subject,i)=>({
      id:'demo-'+i,issuer:'demo',subject,displayName:subject,roleId:FlowTeam.memberRole,
      demandIds:[],revenueScopes:[],expiresAt:null,demandWorkstreams:null
    }));
  }
  return {...state,canGrantSuper:true,config:FlowTeam.normalize(state.config)};
}
function teamButton(action,label,id='',primary=false){
  return '<button class="'+(primary?'primary':'outline')+'" type="button" data-team-action="'+action+'" data-team-id="'+esc(id)+'">'+esc(label)+'</button>';
}
function teamScopeText(m){
  if(m.roleId===FlowTeam.memberRole)return '本人负责或参与研发的需求';
  if(FlowTeam.isSystem(m.roleId))return '当前公司空间';
  const parts=[];
  if(m.demandIds.length)parts.push(m.demandIds.length+' 条需求');
  if(m.revenueScopes.length)parts.push(m.revenueScopes.join('、'));
  return parts.join(' · ')||'暂无数据范围';
}
function teamRender(){
  const host=document.querySelector('#team-admin');
  if(!host||!teamPage||teamPage.company!==companyId)return;
  const {config,issuer,login}=teamPage;
  const identity=demoMode?'模拟身份：超级管理员。':'当前身份：'+(teamPage.canGrantSuper?'超级管理员':'管理员')+'。';
  const marker=demoMode?'演练修改仅保存在当前浏览器。':issuer==='sites'?'同事需先获得 Sites 站点访问权，再分配工作台角色。':login==='local'?'当前使用本地 owner。成员授权会在接入公司 SSO 后按登录账号生效。':'按公司 SSO 提供的稳定用户 ID 分配权限。';
  const roleName=id=>config.roles.find(r=>r.id===id)?.name||'未知角色';
  const members=config.members.map(m=>{
    const expired=m.expiresAt&&Date.parse(m.expiresAt)<=Date.now();
    return '<li><div><strong>'+esc(m.displayName||m.subject)+'</strong><small>'+esc(m.displayName?m.subject:'')+'</small></div><div>'+esc(roleName(m.roleId))+'<small>'+esc(teamScopeText(m))+'</small></div><div>'+esc(m.expiresAt?(expired?'已到期 · ':'有效至 ')+new Date(m.expiresAt).toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai'}):'长期有效')+'</div><div class="team-actions">'+(m.roleId===FlowTeam.superRole&&!teamPage.canGrantSuper?'由超级管理员管理':teamButton('member','编辑',m.id)+teamButton('revoke','撤销',m.id))+'</div></li>';
  }).join('');
  const roles=config.roles.map(r=>{
    const count=config.members.filter(m=>m.roleId===r.id).length;
    return '<li><div><strong>'+esc(r.name)+'</strong><small>'+esc(r.description||r.permissions.map(k=>FlowTeam.permissions[k]).join(' · '))+'</small></div><span>'+count+' 项授权</span><div class="team-actions">'+(FlowTeam.isFixed(r.id)?'系统角色':teamButton('role','编辑',r.id)+(count?'':teamButton('deleteRole','删除',r.id)))+'</div></li>';
  }).join('');
  host.innerHTML='<p class="settings-help">'+identity+marker+(demoMode?'':' <a target="_blank" rel="noopener" href="/api/account">查看我的登录账号 ID</a>')+'</p>'+
    '<div class="team-title"><h3>成员分配</h3>'+teamButton('member','分配成员','',true)+'</div>'+
    (members?'<ul class="team-list">'+members+'</ul>':'<p>尚未分配成员。选择角色和数据范围后，同事即可按授权使用工作台。</p>')+
    '<div class="team-title"><h3>角色配置</h3>'+teamButton('role','新建角色')+'</div><ul class="team-list team-roles">'+roles+'</ul>'+
    '<p class="settings-help">部署所有者自动拥有超级管理员权限。这里分配的角色只在当前公司生效。私密需求只对其所属账号可见。</p>';
}
async function loadTeamPage(){
  if(!demoMode&&!workspaceState?.access?.manageMembers)return;
  const ticket=++teamLoadNo,company=companyId;
  teamPage=null;
  try{
    let state;
    if(demoMode)state=teamDemoState();
    else{
      const res=await fetch('/api/team-access?company='+encodeURIComponent(company),{credentials:'same-origin',cache:'no-store'});
      state=await res.json();if(!res.ok)throw Error(state.error||'读取授权失败');
    }
    if(ticket===teamLoadNo)showTeamSnapshot(state,company);
  }catch(e){
    const host=document.querySelector('#team-admin');
    if(host&&ticket===teamLoadNo&&company===companyId)host.innerHTML='<p role="alert">'+esc(e.message)+'</p>'+teamButton('reload','重试');
  }
}
function teamForm(title,fields,op,id){
  openDialog(dhead(title)+'<form id="team-editor" data-operation="'+op+'" data-key="'+esc(id)+'" data-company="'+esc(companyId)+'" data-revision="'+teamPage.revision+'"><div class="dbody">'+fields+
    '<p class="exp-error" role="alert"></p></div><div class="actions"><button class="outline" type="button" data-close>取消</button><button class="primary" type="submit">'+
    (op==='removeMember'?'确认撤销':op==='removeRole'?'确认删除':'保存')+'</button></div></form>');
}
function editTeamRole(r){
  const count=r?teamPage.config.members.filter(m=>m.roleId===r.id).length:0;
  teamForm(r?'编辑角色':'新建角色','<label class="field">角色名称<input name="name" required maxlength="60" value="'+esc(r?.name)+'" placeholder="例如：排期协调人"></label><fieldset class="team-checks"><legend>允许的操作</legend>'+
    Object.entries(FlowTeam.permissions).map(([k,label])=>'<label><input type="checkbox" name="permission" value="'+k+'" '+(r?.permissions.includes(k)?'checked':'')+'>'+label+'</label>').join('')+'</fieldset>'+
    (count?'<p>保存后会更新使用此角色的 '+count+' 项授权。</p>':''),'saveRole',r?.id||activityUuid());
}
function teamDateInput(instant){
  return instant&&Number.isFinite(Date.parse(instant))?new Date(Date.parse(instant)+8*3600000).toISOString().slice(0,10):'';
}
function scopeCheckboxes(field,choices,selected){
  return choices.map(([value,label])=>'<label><input type="checkbox" name="'+field+'" value="'+esc(value)+'" '+(selected.includes(value)?'checked':'')+'>'+esc(label)+'</label>').join('');
}
function editTeamMember(m){
  const roles=teamPage.config.roles.filter(r=>r.id!==FlowTeam.superRole||teamPage.canGrantSuper);
  if(!roles.length){toast('请先创建角色');return;}
  const roleId=m?.roleId||roles[0].id,selected=m?.demandIds||[];
  const available=rows.filter(r=>!r.archived&&r.visibility!=='private').map(r=>[r.id,'AD-'+r.id+' · '+r.title]);
  for(const id of selected)if(!available.some(([v])=>v===id))available.push([id,'AD-'+id+'（已有授权）']);
  const scenes=[...new Set([...databaseRecords('revenue').map(r=>r.workstreamId||r.scene),...(m?.revenueScopes||[])].filter(Boolean))].sort();
  const options=roles.map(r=>'<option value="'+esc(r.id)+'" '+(roleId===r.id?'selected':'')+'>'+esc(r.name)+(FlowTeam.isFixed(r.id)?'（系统角色）':'')+'</option>').join('');
  const demandChoices=scopeCheckboxes('demandIds',available,selected);
  teamForm(m?'编辑成员授权':'分配成员','<label class="field">登录账号 ID<input name="subject" required maxlength="256" '+(m?'readonly':'')+' value="'+esc(m?.subject)+'" placeholder="'+(teamPage.issuer==='sites'?'Sites 登录账号 ID':'身份系统用户 ID')+'"></label>'+
    (!demoMode?'<p class="settings-help">同事登录后可通过 <a href="/api/account" target="_blank" rel="noopener">我的登录账号 ID</a> 查看并复制。</p>':'')+
    '<div class="formgrid"><label class="field">显示名称<input name="displayName" maxlength="80" value="'+esc(m?.displayName)+'"></label><label class="field">角色<select name="roleId">'+options+'</select></label></div><p class="settings-help" data-team-rights></p>'+
    '<fieldset data-team-scope="demands" class="team-checks"><legend>指派需求</legend>'+(m?.demandWorkstreams?'<p>此授权还限于原业务线 '+esc(m.demandWorkstreams.join('、'))+'。</p>':'')+
    (available.length?'<input type="search" data-team-search aria-label="搜索可指派需求" placeholder="搜索需求名称或编号"><div class="team-choices">'+demandChoices+'</div>':'<p>当前没有可指派的共享需求。</p>')+'</fieldset>'+
    '<fieldset data-team-scope="revenue" class="team-checks"><legend>收入范围</legend><div class="team-choices">'+scopeCheckboxes('revenueScope',scenes.map(s=>[s,s]),m?.revenueScopes||[])+'</div>'+
    '<label class="field">补充业务范围<input name="extraScopes" placeholder="可输入业务线或场景，多项用逗号分开"></label></fieldset>'+
    '<label class="field">有效至（北京时间，留空长期有效）<input type="date" name="expiry" value="'+teamDateInput(m?.expiresAt)+'"></label>','saveMember',m?.id||activityUuid());
  showTeamScopes(dialog.querySelector('#team-editor'));
}
function showTeamScopes(form){
  const r=teamPage.config.roles.find(r=>r.id===form.elements.roleId.value);
  form.querySelector('[data-team-rights]').textContent=r?r.description||r.permissions.map(k=>FlowTeam.permissions[k]).join(' · '):'';
  for(const [key,permission] of [['demands','demand.read'],['revenue','revenue.summary.read']]){
    const panel=form.querySelector('[data-team-scope="'+key+'"]');
    panel.hidden=panel.disabled=!r?.permissions.includes(permission);
  }
}
document.addEventListener('change',e=>{
  if(e.target.form?.id==='team-editor'&&e.target.name==='roleId')showTeamScopes(e.target.form);
});
document.addEventListener('input',e=>{
  if(!e.target.matches?.('[data-team-search]'))return;
  const q=e.target.value.trim().toLowerCase();
  for(const label of e.target.parentElement.querySelectorAll('.team-choices label'))label.hidden=!label.textContent.toLowerCase().includes(q);
});
document.addEventListener('click',e=>{
  const b=e.target.closest('[data-team-action]');if(!b)return;
  const action=b.dataset.teamAction,id=b.dataset.teamId;
  if(action==='reload')return loadTeamPage();
  if(!teamPage||teamPage.company!==companyId)return;
  const member=teamPage.config.members.find(m=>m.id===id),role=teamPage.config.roles.find(r=>r.id===id);
  if(action==='role')return editTeamRole(role);
  if(action==='member')return editTeamMember(member);
  if(action==='revoke'&&member){
    const roleName=teamPage.config.roles.find(r=>r.id===member.roleId)?.name||member.roleId;
    teamForm('撤销成员授权','<p>'+esc(member.displayName||member.subject)+' · '+esc(roleName)+'</p><p>账号：'+esc(member.subject)+'<br>授权范围：'+esc(teamScopeText(member))+'</p><p>确认撤销这项授权？下次请求将使用剩余授权。</p>','removeMember',id);
  }
  if(action==='deleteRole'&&role)teamForm('删除角色','<p>删除未被分配的角色「'+esc(role.name)+'」？</p>','removeRole',id);
});
document.addEventListener('submit',async e=>{
  const f=e.target;if(f.id!=='team-editor')return;
  e.preventDefault();
  const state=teamPage,company=f.dataset.company,revision=Number(f.dataset.revision),error=f.querySelector('[role="alert"]'),submit=f.querySelector('[type="submit"]');
  if(!state||state.company!==company||companyId!==company||submit.disabled)return;
  const fd=new FormData(f),type=f.dataset.operation,id=f.dataset.key,op={type,id};
  if(type==='saveRole')Object.assign(op,{name:fd.get('name'),permissions:fd.getAll('permission')});
  if(type==='saveMember'){
    const date=fd.get('expiry'),old=state.config.members.find(m=>m.id===id);
    const expiry=date===teamDateInput(old?.expiresAt)?old?.expiresAt||null:date?new Date(date+'T23:59:59.999+08:00').toISOString():null;
    Object.assign(op,{subject:fd.get('subject'),displayName:fd.get('displayName'),roleId:fd.get('roleId'),demandIds:fd.getAll('demandIds').map(Number),
      revenueScopes:[...new Set([...fd.getAll('revenueScope'),...String(fd.get('extraScopes')||'').split(/[,，、\n]/).map(s=>s.trim()).filter(Boolean)])],expiresAt:expiry});
  }
  submit.disabled=true;
  try{
    const config=FlowTeam.apply(state.config,op,state.issuer,state.canGrantSuper);
    let updated;
    if(demoMode){
      if(teamDemoState().revision!==revision)throw Error('演练配置已更新，请重新载入');
      updated={config,canGrantSuper:true,revision:revision+1,issuer:'demo',login:'demo'};localStorage.setItem(teamDemoKey(),JSON.stringify(updated));
    }else{
      const res=await fetch('/api/team-access?company='+encodeURIComponent(company),{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify({revision,operation:op})});
      updated=await res.json();if(!res.ok)throw Error(updated.error||'保存失败');
    }
    if(company===companyId){
      showTeamSnapshot(updated,company);
      if(dialog.querySelector('#team-editor')===f)dialog.close();
      toast('已保存权限配置');
    }
  }catch(err){error.textContent=err.message;submit.disabled=false;
    if(err.message.includes('重新载入')){
      const reload=document.createElement('button');reload.type='button';reload.className='outline';reload.textContent='载入最新授权';
      reload.onclick=()=>{dialog.close();loadTeamPage();};error.append(' ',reload);
    }
  }
});

'use strict';

const feedbackStates=['待跟进','跟进中','已处理'];
const feedbackFilter={status:['待跟进','跟进中'],owner:[]};
let savedFeedbackId='',feedbackDialogAbort=null;
function feedbackNetworkError(ex){
  if(!ex||typeof ex!=='object'||Number(ex.status)>0)return false;
  const name=String(ex.name||'');
  const msg=String(ex.message||'').trim();
  const code=String(ex.code||'').trim().toUpperCase().replace(/-/g,'_');
  const kind=String(ex.kind||ex.type||ex.category||ex.errorType||'').trim().toLowerCase().replace(/-/g,'_');
  if(ex.isNetworkError===true||ex.networkError===true||ex.network===true||ex.offline===true||name==='NetworkError')return true;
  if(kind==='network'||kind==='network_error'||kind==='network_offline'||kind==='offline')return true;
  if(/^(NETWORK(_ERROR|_OFFLINE)?|ERR_NETWORK(_CHANGED)?|OFFLINE|FETCH_ERROR|FETCH_FAILED|ERR_INTERNET_DISCONNECTED|ERR_CONNECTION_(REFUSED|RESET|CLOSED|ABORTED)|ERR_NAME_NOT_RESOLVED|ECONNREFUSED|ECONNRESET|ENOTFOUND|ENETUNREACH|EHOSTUNREACH)$/.test(code))return true;
  return Boolean((ex instanceof TypeError||name==='TypeError')&&/failed to fetch|fetch failed|networkerror|network\s*(request\s*)?(error|failed)|^load failed\.?$|internet connection appears to be offline|network connection was lost|net::err_/i.test(msg));
}
function focusFeedbackControl(el,fallback){
  const pick=node=>{
    if(!node||!node.isConnected||node.disabled||node.hidden||node.closest?.('[hidden],[inert]'))return false;
    if(typeof node.getClientRects==='function'&&!node.getClientRects().length)return false;
    node.focus({preventScroll:true});
    if(node.closest?.('#feedback-form .dbody'))node.scrollIntoView({block:'nearest',inline:'nearest'});
    return document.activeElement===node;
  };
  if(pick(el))return true;
  if(fallback&&fallback!==el)return pick(fallback);
  return false;
}
function projectFeedback(){return typeof view!=='undefined'&&view.nav==='项目空间';}
function feedbackRecords(){return databaseRecords('feedback');}
function feedbackDemandName(id){
  const demand=rows.find(r=>r.id===id);
  return demand?'AD-'+id+' · '+demand.title:id?'AD-'+id+'（历史需求）':'暂未关联需求';
}
function feedbackOption(value,label,current){
  return '<option value="'+esc(value)+'"'+(String(value)===String(current)?' selected':'')+'>'+esc(label)+'</option>';
}
function feedbackLinked(row,listed){
  // In the project view pending items already have their own controls above.
  // Keep the demand detail intact and preserve links to completed work.
  const shown=new Set(listed?.map(t=>t.feedback?.id).filter(Boolean));
  const items=feedbackRecords().filter(f=>f.demandId===row.id&&!shown.has(f.id)).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
  const active=listed&&projectProgress.active(row)&&row.visibility!=='private';
  const title=active?'已处理跟进':projectFeedback()?'跟进记录':'会议反馈';
  const empty=active?'暂无已处理的跟进。':'这条需求还没有会议反馈。';
  const link=f=>{
    const ref=f.sourceMemory||f.sourceDoc;
    if(!listed||!ref||!Number.isSafeInteger(ref.version)||ref.version<1||!/^[a-zA-Z0-9_-]{1,80}$/.test(ref.id)||
        row.visibility==='private'||workspaceState.access?.restricted)return '';
    const page=f.sourceMemory?'memory':'docs';
    return '<a class="v-link" href="'+esc(ProjectSpace.path(row,page,ref.id,ref.version))+'">'+
      (f.sourceMemory?'创建时手记':'创建时文档')+' · v'+ref.version+'</a>';
  };
  return '<section class="feedback-linked"><div class="feedback-heading"><h3>'+title+' · '+items.length+'</h3>'+feedbackCreateButton(row.id)+'</div>'+
    (items.length?items.map(f=>'<button class="feedback-link" type="button" data-feedback-id="'+esc(f.id)+'" data-feedback-return="'+row.id+'"><span>'+esc(f.text)+'</span><small>'+esc(f.status)+'</small></button>'+link(f)).join(''):'<p>'+empty+'</p>')+'</section>';
}
function feedbackCreateButton(id){
  if(workspaceState.access?.publicReadOnly)return '<a class="outline" href="?demo=hive#demands/feedback">在模拟空间记录</a>';
  return '<button class="'+(id?'outline':'primary')+'" type="button" data-feedback-new="'+(id||'')+'">'+(projectFeedback()?'记录跟进':'记反馈')+'</button>';
}
function feedbackCard(f){
  const due=f.dueDate&&f.status!=='已处理'&&f.dueDate<reportToday();
  return '<article class="feedback-row"><div><div class="feedback-meta"><strong>'+esc(f.status)+'</strong><span>'+esc(f.meetingDate)+'</span>'+
    (f.meeting?'<span>'+esc(f.meeting)+'</span>':'')+'</div><button class="feedback-text" type="button" data-feedback-id="'+esc(f.id)+'">'+esc(f.text)+'</button>'+
    (f.updates.length?'<p class="feedback-last">最近跟进 · '+esc(f.updates.at(-1).note||f.updates.at(-1).status)+'</p>':'')+'</div>'+
    '<div class="feedback-owner">'+esc(f.owner||'未指定负责人')+(f.dueDate?'<small class="'+(due?'feedback-late':'')+'">'+(due?'已逾期 · ':'跟进日 · ')+esc(f.dueDate)+'</small>':'')+'</div>'+
    '<div>'+(rows.some(r=>r.id===f.demandId)?'<button type="button" class="feedback-link" data-feedback-demand="'+f.demandId+'">'+esc(feedbackDemandName(f.demandId))+'</button>':esc(feedbackDemandName(f.demandId)))+'</div>'+
    '<button type="button" class="outline" data-feedback-id="'+esc(f.id)+'">'+(workspaceState.access?.publicReadOnly?'查看':'跟进')+'</button></article>';
}
function renderFeedback(){
  const items=feedbackRecords();
  const owners=[...new Set([...feedbackFilter.owner,...items.map(f=>f.owner).filter(Boolean)])].sort((a,b)=>a.localeCompare(b,'zh'));
  $('#feedback-space').innerHTML='<div class="feedback-heading"><h2>会议反馈</h2>'+feedbackCreateButton()+'</div>'+
    (typeof workspaceState.access?.publicReadOnly==='boolean'?'<p>公开体验库对访客可见，请仅填写示例内容。</p>':'')+
    '<div class="feedback-filters">'+multiPicker('feedback-status','状态',feedbackStates,feedbackFilter.status)+
    multiPicker('feedback-owner','负责人',owners.map(id=>[id,assignmentDisplay(id)]),feedbackFilter.owner)+'<span id="feedback-count"></span></div><div id="feedback-results"></div>';
  drawFeedbackResults();
}
function drawFeedbackResults(){
  const items=feedbackRecords();
  const filtered=items.filter(f=>anySelected(feedbackFilter.owner,[f.owner])&&anySelected(feedbackFilter.status,[f.status]))
    .sort((a,b)=>Number(a.status==='已处理')-Number(b.status==='已处理')||(a.dueDate||'9999').localeCompare(b.dueDate||'9999')||b.updatedAt.localeCompare(a.updatedAt));
  $('#feedback-count').textContent=filtered.length+' 条反馈';
  const saved=items.find(f=>f.id===savedFeedbackId);
  savedFeedbackId='';
  const receipt=saved&&!filtered.includes(saved)?'<p class="feedback-last" role="status">'+esc(feedbackDemandName(saved.demandId))+
    ' · 已保存，不在当前筛选中，剩余 '+filtered.length+' 条。<button type="button" class="feedback-link" data-feedback-id="'+esc(saved.id)+'">'+
    (saved.status==='已处理'?'查看已处理项':'查看刚保存的反馈')+'</button></p>':'';
  $('#feedback-results').innerHTML=receipt+(filtered.length?filtered.map(feedbackCard).join(''):receipt?'':'<p class="feedback-empty">'+(items.length?'当前筛选下没有反馈。':'还没有会议反馈。散会后点「记反馈」，先记下要跟进的事。')+'</p>');
}

function feedbackForm(item,demandId=null,back=null,draft=null){
  const readonly=Boolean(workspaceState.access?.publicReadOnly);
  const today=reportToday();
  const workday=typeof chinaNextWorkday==='function'&&chinaNextWorkday(today)!==revDay(today,1)?'<button type="button" data-feedback-days="workday">下个工作日</button>':'';
  const id=item?.id||activityUuid(),link=item?.demandId??demandId;
  const inProject=projectFeedback()&&!!link;
  const project=inProject&&rows.find(r=>r.id===link);
  const owners=project&&!item?demandOwners(project):[];
  const memory=item?.sourceMemory||draft?.sourceMemory;
  const check=item&&memory&&item.status!=='已处理'&&project&&ProjectMemoryFollow.eligible(project);
  const origin=item?.sourceDoc||draft?.sourceDoc;
  const doc=origin&&project&&ProjectWriter.docs(project).find(d=>d.id===origin.id);
  const context=memory&&project?(item?'<div class="v-doc-origin">'+icon('docs')+'项目记忆 · v'+Number(memory.version)+
    (check?' · 创建时关联<button type="button" class="v-link" data-check-review>核对手记</button></div>'+
      '<div data-recheck-source role="status" hidden></div>':' · 创建时关联的手记版本</div>'):
    '<div class="v-doc-origin">'+icon('docs')+'<span data-source-title></span><button type="button" class="v-link" data-source-read>核对手记</button></div>'+
    '<div data-recheck-source role="status" hidden></div>'):doc?'<p class="v-doc-origin">'+icon('docs')+esc(doc.title)+' · v'+Number(origin.version)+
    (doc.version===origin.version?'':' · 文档已更新')+'</p>':'';
  const linkedRows=rows.filter(r=>!r.archived||r.id===link);
  const history=item?.updates.length?'<section class="feedback-history"><h3>跟进记录</h3><ol>'+[...item.updates].reverse().map(u=>'<li><small>'+esc(activityTime(u.at))+' · '+esc(u.status)+'</small><p>'+esc(u.note)+'</p></li>').join('')+'</ol></section>':'';
  const savingThing=item||inProject?'跟进':'反馈';
  const defaultSubmitLabel=item||inProject?'保存跟进':'保存反馈';
  openDialog(dhead(inProject?(item?'更新跟进':'记录跟进'):item?'跟进反馈':'记会议反馈')+'<form id="feedback-form" data-watch-draft data-feedback-key="'+esc(id)+'" data-back="'+(back||'')+'" data-version="'+esc(item?.updatedAt||'')+'"><div class="dbody">'+
    '<fieldset class="feedback-fields"'+(readonly?' disabled':'')+'>'+context+'<label class="field">'+(inProject?'跟进事项':'反馈内容')+'<textarea name="text" rows="3" required maxlength="2000" placeholder="'+(inProject?'下一步要做什么？':'会上提了什么？需要解决什么问题？')+'">'+esc(item?.text??draft?.text)+'</textarea></label>'+
    (inProject?'<details class="v-meeting"><summary>会议信息（选填）</summary>':'')+
    '<div class="formgrid"><label class="field">会议日期<input type="date" name="meetingDate" required value="'+esc(item?.meetingDate??draft?.meetingDate??today)+'"></label><label class="field">会议名称<input name="meeting" maxlength="120" value="'+esc(item?.meeting??draft?.meeting)+'" placeholder="例如：策略周会"></label></div>'+
    (inProject?'</details>':'')+
    '<label class="field">关联需求<select name="demandId"'+(inProject?' aria-readonly="true" class="v-fixed-demand"':'')+'>'+(inProject?feedbackOption(link,feedbackDemandName(link),link):feedbackOption('','暂不关联',link)+
    (link&&!linkedRows.some(r=>r.id===link)?feedbackOption(link,feedbackDemandName(link),link):'')+linkedRows.map(r=>feedbackOption(r.id,feedbackDemandName(r.id),link)).join(''))+'</select></label>'+
    '<div class="formgrid"><label class="field">跟进人'+assignmentSelect(item?.owner??(draft?.memoryKind==='action'?draft.owner||'':owners.length===1?owners[0]:''),true)+'</label><div><label class="field">下次跟进日期<input type="date" name="dueDate" value="'+esc(item?.dueDate??draft?.dueDate??(inProject?revDay(today,1):''))+'"></label>'+
    (readonly?'':'<div class="followup-dates" role="group" aria-label="填入下次跟进日期"><button type="button" data-feedback-days="1">明天</button>'+workday+'<button type="button" data-feedback-days="3">3 个完整日后</button><button type="button" data-feedback-days="7">一周后</button></div>')+'</div></div>'+
    (item?'<label class="field">处理状态<select name="status">'+feedbackStates.map(s=>feedbackOption(s,s,item.status)).join('')+'</select></label>':'')+
    (item&&!readonly?'<label class="field">本次跟进<textarea rows="2" name="note" maxlength="1500" placeholder="补充进展、下一步或处理结论"></textarea></label>':'')+'</fieldset>'+history+
    '</div><div class="feedback-bar"><div class="feedback-save-status" data-feedback-status role="status" aria-live="polite" tabindex="-1" hidden></div><p class="exp-error" role="alert" tabindex="-1"></p></div>'+
    '<div class="actions"><button type="button" class="outline" data-close>关闭</button>'+
    (readonly?'':'<button class="primary" type="submit">'+defaultSubmitLabel+'</button>')+
    (readonly||item||inProject?'':'<button type="submit" class="outline" data-feedback-continue title="保存后沿用会议日期和关联需求">保存并继续</button>')+'</div></form>');
  const form=dialog.querySelector('#feedback-form');
  feedbackDialogAbort?.abort();
  const formCtrl=new AbortController();
  feedbackDialogAbort=formCtrl;
  const cleanup=()=>{
    formCtrl.abort();
    if(feedbackDialogAbort===formCtrl)feedbackDialogAbort=null;
  };
  const startCompany=companyId;
  const startUser=globalThis.ProjectSpace?.userKey?.();
  const startVisit=globalThis.ProjectSpace?.visitKey?.();
  const startedInProject=inProject;
  const formDemandId=link;
  const startHash=location.hash;
  const isSameIdentity=()=>companyId===startCompany&&
    (!globalThis.ProjectSpace?.userKey||ProjectSpace.userKey()===startUser)&&
    (!globalThis.ProjectSpace?.visitKey||ProjectSpace.visitKey()===startVisit);
  const dbody=form.querySelector('.dbody');
  const fields=form.querySelector('.feedback-fields');
  const statusEl=form.querySelector('[data-feedback-status]');
  const errorEl=form.querySelector('[role="alert"]');
  const primarySubmit=form.querySelector('[type="submit"]');
  let isSaving=false,fieldsWasDisabled=Boolean(readonly),lockedCloseBtns=[];
  const savingText=()=>location.hash!==startHash
    ?'正在保存'+savingThing+'，请稍候，完成后将停留在当前页面…'
    :'正在保存'+savingThing+'，请稍候，勿重复提交…';
  const setSaving=saving=>{
    if(saving){
      if(isSaving)return;
      isSaving=true;
      fieldsWasDisabled=Boolean(fields?.disabled);
      form.dataset.editorSaving='';
      form.setAttribute('aria-busy','true');
      if(dbody)dbody.inert=true;
      if(fields)fields.disabled=true;
      for(const btn of form.querySelectorAll('[type="submit"]'))btn.disabled=true;
      if(primarySubmit)primarySubmit.textContent='正在保存…';
      lockedCloseBtns=[
        ...(dialog.contains(form)?dialog.querySelectorAll('.dhead [data-close]'):[]),
        ...form.querySelectorAll('.actions [data-close]')
      ];
      for(const btn of lockedCloseBtns)btn.setAttribute('aria-disabled','true');
      if(errorEl)errorEl.textContent='';
      if(statusEl){
        statusEl.hidden=false;
        statusEl.textContent=savingText();
        statusEl.focus({preventScroll:true});
      }
      return;
    }
    if(!isSaving)return;
    isSaving=false;
    delete form.dataset.editorSaving;
    form.removeAttribute('aria-busy');
    if(dbody)dbody.inert=false;
    if(fields)fields.disabled=fieldsWasDisabled;
    for(const btn of lockedCloseBtns)btn.removeAttribute('aria-disabled');
    lockedCloseBtns=[];
    if(primarySubmit)primarySubmit.textContent=defaultSubmitLabel;
    if(statusEl){
      statusEl.hidden=true;
      statusEl.textContent='';
    }
  };
  form.resetSubmitLabel=()=>{
    if(primarySubmit&&!form.hasAttribute('data-editor-saving')&&!form._retryState)primarySubmit.textContent=defaultSubmitLabel;
  };
  form.notifySavingBlocked=()=>{
    if(!form.hasAttribute('data-editor-saving')||!statusEl)return;
    statusEl.hidden=false;
    statusEl.textContent='正在保存'+savingThing+'，请等待本次结果完成后再关闭，无需重复提交。';
    statusEl.focus({preventScroll:true});
  };
  form._feedbackCtx={
    startCompany,startUser,startVisit,startedInProject,formDemandId,startHash,
    defaultSubmitLabel,isSameIdentity,setSaving,cleanup
  };
  window.addEventListener('hashchange',()=>{
    if(!form.isConnected||dialog.querySelector('#feedback-form')!==form||!dialog.open){
      cleanup();
      return;
    }
    if(form.hasAttribute('data-editor-saving')&&statusEl){
      statusEl.hidden=false;
      statusEl.textContent=savingText();
      if(document.activeElement!==statusEl)statusEl.focus({preventScroll:true});
    }
  },{signal:formCtrl.signal});
  dialog.addEventListener('close',()=>{
    const ownForm=dialog.querySelector('#feedback-form')===form;
    cleanup();
    if(!ownForm||form._saved)return;
    if(!isSameIdentity()||document.querySelector('dialog[open]'))return;
    if(typeof form.afterMemoryFollowSave?.onCancel==='function'){
      form.afterMemoryFollowSave.onCancel();
    }else if(startedInProject&&projectFeedback()){
      globalThis.ProjectSpace?.focusListReturn?.({
        rowId:formDemandId,startUser,startVisit,preferToday:false
      });
    }
  },{signal:formCtrl.signal});
  if(memory&&project&&!item)ProjectMemoryFollow.attach(form,project,memory,draft?.memoryKind,draft?.afterSave);
  if(doc)form.sourceDoc={id:doc.id,version:origin.version};
  if(doc&&draft?.sourceDocMark)form.sourceDocMark=draft.sourceDocMark;
  if(check)ProjectMemoryFollow.review(form,project,item,draft?.review);
  if(!readonly&&!(check&&draft?.review))form.querySelector(item?'[name="note"]':'[name="text"]')?.focus();
}
document.addEventListener('click',e=>{
  const b=e.target.closest('[data-feedback-new],[data-feedback-id],[data-feedback-demand],[data-feedback-days]');
  if(!b)return;
  if(b.hasAttribute('data-feedback-days')){
    const form=b.form;
    if(!workspaceState.access?.publicReadOnly&&form?.id==='feedback-form'&&!form.inert&&!form.hasAttribute('data-editor-saving')){
      const days=b.dataset.feedbackDays;
      form.elements.dueDate.value=days==='workday'?chinaNextWorkday(reportToday()):revDay(reportToday(),Number(days));
    }
    return;
  }
  if(b.hasAttribute('data-feedback-demand'))return details(Number(b.dataset.feedbackDemand));
  if(b.hasAttribute('data-feedback-new')){
    const demand=Number(b.dataset.feedbackNew)||null;
    return feedbackForm(null,demand,demand);
  }
  if(b.hasAttribute('data-feedback-check')){
    if(!ProjectMemoryFollow.openReview(b.dataset.feedbackId,b.dataset.feedbackCheck,()=>b.closest('#project-inbox')?.close()))
      toast('跟进已处理或关联已变化，请在项目中重新核对。');
    return;
  }
  const item=feedbackRecords().find(f=>f.id===b.dataset.feedbackId);
  if(item)feedbackForm(item,null,Number(b.dataset.feedbackReturn)||null);
});
document.addEventListener('submit',async e=>{
  const form=e.target;
  if(form.id!=='feedback-form')return;
  e.preventDefault();
  if(workspaceState.access?.publicReadOnly)return;
  const submit=form.querySelector('[type="submit"]'),error=form.querySelector('[role="alert"]');
  if(!submit||submit.disabled||form.hasAttribute('data-editor-saving'))return;
  const ctx=form._feedbackCtx||{};
  const startCompany=ctx.startCompany??companyId;
  const startUser=ctx.startUser??globalThis.ProjectSpace?.userKey?.();
  const startVisit=ctx.startVisit??globalThis.ProjectSpace?.visitKey?.();
  const startedInProject=Boolean(ctx.startedInProject);
  const defaultSubmitLabel=ctx.defaultSubmitLabel||submit.textContent||'保存跟进';
  const isSameIdentity=ctx.isSameIdentity||(()=>companyId===startCompany&&
    (!globalThis.ProjectSpace?.userKey||ProjectSpace.userKey()===startUser)&&
    (!globalThis.ProjectSpace?.visitKey||ProjectSpace.visitKey()===startVisit));
  const isActiveForm=()=>Boolean(dialog.open&&document.querySelector('#feedback-form')===form);
  const setSaving=ctx.setSaving||(saving=>{
    if(saving){submit.disabled=true;form.dataset.editorSaving='';form.setAttribute('aria-busy','true');}
    else{delete form.dataset.editorSaving;form.removeAttribute('aria-busy');}
  });
  const fd=new FormData(form),field=k=>String(fd.get(k)||'').trim();
  if(!field('text')){
    error.textContent='请填写反馈内容。';
    focusFeedbackControl(form.elements.text,error);
    return;
  }
  const items=feedbackRecords(),id=form.dataset.feedbackKey,old=items.find(f=>f.id===id);
  if((old?.updatedAt||'')!==form.dataset.version){
    form._retryState=null;
    error.textContent='这条反馈已更新，请重新打开后继续填写。';
    focusFeedbackControl(error);
    return;
  }
  const status=old?field('status'):'待跟进',note=field('note');
  const demandIdVal=Number(field('demandId'))||null;
  const memory=old?.sourceMemory||form.sourceMemory;
  if(!old&&memory&&!form.memoryActive?.()){
    form._retryState=null;
    error.textContent='当前项目或账号已变化，请重新进入项目。';
    focusFeedbackControl(error);
    return;
  }
  const sourceMemory=memory&&demandIdVal===(old?.demandId??Number(form.dataset.back))?memory:undefined;
  const feedbackReview=status==='已处理'?form.feedbackReview:undefined;
  if(feedbackReview&&(!sourceMemory||!form.memoryActive?.())){
    form._retryState=null;
    error.textContent='当前项目或账号已变化，请重新核对。';
    focusFeedbackControl(error);
    return;
  }
  const origin=old?.sourceDoc||form.sourceDoc;
  const sourceDoc=origin&&demandIdVal===(old?.demandId??Number(form.dataset.back))?origin:undefined;
  const sourceDocMark=sourceDoc&&(old?.sourceDocMark||form.sourceDocMark)?(old?.sourceDocMark||form.sourceDocMark):undefined;
  const validDay=value=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;
  const meetingDate=field('meetingDate'),dueDate=field('dueDate');
  if(!validDay(meetingDate)||dueDate&&!validDay(dueDate)){
    error.textContent='请检查会议日期和下次跟进日期。';
    if(!validDay(meetingDate)){
      const meetingDetails=form.querySelector('details.v-meeting');
      if(meetingDetails)meetingDetails.open=true;
      focusFeedbackControl(form.elements.meetingDate,error);
    }else{
      focusFeedbackControl(form.elements.dueDate,error);
    }
    return;
  }
  if(demandIdVal&&demandIdVal!==old?.demandId&&!rows.some(r=>r.id===demandIdVal)){
    error.textContent='关联需求已不可用，请核对后再保存。';
    focusFeedbackControl(form.elements.demandId,error);
    return;
  }
  const textVal=field('text'),meetingVal=field('meeting'),ownerVal=field('owner');
  const retrySig=JSON.stringify([
    companyId,workspaceState?.access?.preferenceOwner||'',workspaceState?.revision,
    id,old?.updatedAt||'',textVal,meetingDate,meetingVal,ownerVal,dueDate,demandIdVal,status,note,
    sourceMemory||null,feedbackReview||null,sourceDoc||null,sourceDocMark||null
  ]);
  const prevRetry=isSameIdentity()?form._retryState:null;
  const freshNow=()=>{
    const iso=new Date().toISOString();
    if(!prevRetry?.now||iso!==prevRetry.now)return iso;
    const ms=Date.parse(prevRetry.now);
    return Number.isFinite(ms)?new Date(ms+1).toISOString():iso;
  };
  const now=prevRetry&&prevRetry.sig===retrySig?prevRetry.now:freshNow();
  const entry={id,text:textVal,meetingDate,meeting:meetingVal,owner:ownerVal,dueDate,
    demandId:demandIdVal,status,createdAt:old?.createdAt||now,updatedAt:now,updates:old?.updates||[]};
  if(sourceMemory)entry.sourceMemory=sourceMemory;
  if(sourceDoc)entry.sourceDoc=sourceDoc;
  if(sourceDocMark)entry.sourceDocMark=sourceDocMark;
  if(old){
    const changes=[];
    if(feedbackReview)changes.push('已核对项目记忆 v'+feedbackReview.version+' · '+FlowMemory.states[feedbackReview.state]);
    for(const [k,label] of [['status','状态'],['owner','跟进人'],['dueDate','下次跟进日期'],['demandId','关联需求']]){
      if(entry[k]!==old[k])changes.push(label+'：'+(old[k]||'未设置')+' → '+(entry[k]||'未设置'));
    }
    if(entry.text!==old.text||entry.meeting!==old.meeting||entry.meetingDate!==old.meetingDate)changes.push('更新了会议记录');
    if(!note&&!changes.length){
      dialog.close();
      if(form.dataset.back&&!projectFeedback()&&!startedInProject)details(Number(form.dataset.back));
      return;
    }
    entry.updates=[...entry.updates,{at:now,status,note:[note,...changes].filter(Boolean).join('\n')}];
  }
  const another=!old&&Boolean(e.submitter?.hasAttribute('data-feedback-continue'));
  setSaving(true);
  try{
    if(!old&&entry.sourceMemory&&projectFeedback()&&demoMode){
      await ProjectMemoryFollow.verify(rows.find(r=>r.id===entry.demandId),entry.sourceMemory);
      if(!form.memoryActive?.()){
        form._retryState=null;
        setSaving(false);
        if(isActiveForm()){
          for(const btn of form.querySelectorAll('[type="submit"]'))btn.disabled=true;
          error.textContent='当前项目或账号已变化，本次尚未保存，已保留你的文字。';
          focusFeedbackControl(error,form.querySelector('.actions [data-close]'));
        }
        return;
      }
    }
    if(feedbackReview&&demoMode)await form.checkReview();
    await writeCollections({feedback:old?items.map(f=>f.id===id?entry:f):[...items,entry]},{feedbackReview});
    form._retryState=null;
  }catch(ex){
    setSaving(false);
    if(!isActiveForm()){
      form._retryState=null;
      return;
    }
    if(!isSameIdentity()){
      form._retryState=null;
      for(const btn of form.querySelectorAll('[type="submit"]'))btn.disabled=true;
      error.textContent='当前项目或账号已变化，本次尚未保存，已保留你的文字。';
      focusFeedbackControl(error,form.querySelector('.actions [data-close]'));
      return;
    }
    if((!old||feedbackReview)&&ex?.code==='MEMORY_SOURCE_CHANGED'){
      form._retryState=null;
      for(const btn of form.querySelectorAll('[type="submit"]'))btn.disabled=true;
      error.textContent='保存前来源手记已更新，本次尚未保存，已保留你的文字。请先核对最新手记。';
      if(typeof form.inspectMemory==='function'){
        void form.inspectMemory(true);
        const ae=document.activeElement;
        if(!ae||!dialog.contains(ae)||ae===dialog||ae===form||ae.disabled||ae.hidden||ae.closest?.('[hidden],[inert]')){
          focusFeedbackControl(error,form.querySelector('.actions [data-close]'));
        }
      }else{
        focusFeedbackControl(error,form.querySelector('.actions [data-close]'));
      }
      return;
    }
    const isNetworkError=feedbackNetworkError(ex),errStatus=isNetworkError?0:Number(ex&&ex.status);
    if(isNetworkError||(errStatus>=200&&errStatus<300)||(errStatus>=500&&errStatus<600)){
      form._retryState={sig:retrySig,now};
      for(const btn of form.querySelectorAll('[type="submit"]'))btn.disabled=false;
      submit.textContent='重试保存';
      error.textContent=isNetworkError?'网络连接异常，本次尚未确认保存。已保留你的文字，未自动重发，请恢复连接后手动重试。':'服务响应异常，本次尚未确认是否保存成功。已保留你的文字，未自动重发，请稍后手动重试。';
      focusFeedbackControl(submit,error);
      return;
    }
    form._retryState=null;
    const rawMsg=String(ex?.message||'保存失败').trim();
    const hardFail=Boolean(ex?.status===401||ex?.status===403||workspaceState?.access?.publicReadOnly||workspaceState?.access?.restricted);
    const alreadyExplained=/已保留|未自动重发/.test(rawMsg);
    error.textContent=!(Number(ex?.status)>=400)||alreadyExplained?rawMsg:rawMsg+(/[。！？.!?]$/.test(rawMsg)?'':'。')+(Number(ex?.status)>=500?'无法确认是否已保存，已保留你的文字，未自动重发，请刷新确认后再试。':'本次尚未保存，已保留你的文字，未自动重发。');
    if(hardFail){
      for(const btn of form.querySelectorAll('[type="submit"]'))btn.disabled=true;
      focusFeedbackControl(error,form.querySelector('.actions [data-close]'));
    }else{
      for(const btn of form.querySelectorAll('[type="submit"]'))btn.disabled=false;
      submit.textContent=ex?.status>=500?'重试保存':defaultSubmitLabel;
      focusFeedbackControl(submit,error);
    }
    return;
  }finally{
    setSaving(false);
  }
  savedFeedbackId=entry.id;
  let lostSource=false;
  if(!old&&entry.sourceDoc&&demoMode&&globalThis.ProjectEditions?.simulate){
    const r=rows.find(r=>r.id===entry.demandId);
    try{if(r)await ProjectEditions.simulate(r,ProjectWriter.docs(r).find(d=>d.id===entry.sourceDoc.id),entry.sourceDoc.version);}
    catch{lostSource=true;}
  }
  const sameIdentity=isSameIdentity();
  const activeForm=isActiveForm();
  const toastMsg=lostSource?'跟进已保存，本机未能保留创建时的文档版本。':old||projectFeedback()||startedInProject?'已保存跟进':'已记录反馈';
  const back=Number(form.dataset.back);
  ctx.cleanup?.();
  if(activeForm){
    form._saved=true;
    const linked=rows.find(r=>r.id===entry.demandId);
    if(another&&sameIdentity&&!workspaceState.access?.publicReadOnly&&(!entry.demandId||linked)){
      render();
      feedbackForm(null,entry.demandId,back,{meetingDate:entry.meetingDate,meeting:linked?.visibility==='private'?'':entry.meeting});
      if(back)dialog.dataset.returnDemand=String(back);
      toast('已保存，下一条沿用会议日期和关联需求');
      return;
    }
    const finish=form.afterMemoryFollowSave;
    dialog.close();
    const resume=sameIdentity?finish?.beforeRender?.(entry):null;
    if(!workspaceState?.access?.restricted)render();
    if(sameIdentity)toast(toastMsg);
    if(resume){
      resume();
    }else if(sameIdentity&&startedInProject&&projectFeedback()&&!document.querySelector('dialog[open]')){
      globalThis.ProjectSpace?.focusListReturn?.({
        rowId:entry.demandId||back,startUser,startVisit,preferToday:false
      });
    }
    if(sameIdentity&&back&&!projectFeedback()&&!startedInProject&&!document.querySelector('dialog[open]'))details(back);
    return;
  }
  if(sameIdentity)toast(toastMsg);
});

'use strict';
globalThis.ProjectInbox=(()=>{
  let modal,counts={},total=0,filter='',tab='',page=1,items=[],apps=[],busy=false,sequence=0,started=false;
  const names={pending:'待确认',stale:'需要复核',approved:'已更新',rejected:'已忽略',revoked:'来源已停用',expired:'已过期'};
  const time=stamp=>stamp?new Date(stamp).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}):'—';
  const eligible=row=>row&&!row.archived&&row.state!=='已结束'&&row.visibility!=='private'&&(!workspaceState.access?.restricted||row.canEditDelivery);
  const targets=()=>workspaceState.records.demands.filter(eligible);
  const marker=n=>n?' <b>'+n+'</b>':'';
  function launch(row,compact=false){
    if(demoMode||!eligible(row))return '';
    const n=counts[row.id]||0;
    return '<button type="button" class="'+(compact?'scene-link':'outline')+'" data-inbox="'+row.id+'" '+
      (compact?'data-compact '+(!n?'hidden':''):'')+'>'+(n?'待确认'+marker(n):'排期建议')+'</button>';
  }
  async function api(route,body){
    const url=new URL('/api/agent/v1/'+route,location.origin);
    url.searchParams.set('company',companyId);
    const response=await fetch(url,{cache:'no-store',credentials:'same-origin',method:body?'POST':'GET',
      ...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
    const data=await response.json().catch(()=>({error:'请检查登录状态后重试'}));
    if(!response.ok||data.error)throw Error(data.error||'请求失败，请重试');
    return data;
  }
  let poll=0;
  async function badges(){
    if(demoMode||document.hidden||!workspaceState||workspaceState.access?.restricted&&!workspaceState.access.canEditDelivery)return;
    const check=++poll;
    try{
      const data=await api('suggestions?view=counts');
      if(check!==poll||!data.counts)return;
      counts=data.counts;total=data.count;
      for(const button of document.querySelectorAll('[data-inbox]')){
        const id=button.dataset.inbox,n=id?counts[id]:total;
        button.hidden=button.hasAttribute('data-compact')&&!n;
        button.innerHTML=id?(n?'待确认'+marker(n):'排期建议'):icon('check')+'<span>待确认</span>'+marker(n);
        if(!id)button.setAttribute('aria-label','我的待确认 · '+total+' 项');
      }
    }catch{/* The inbox itself reports errors. Never block workspace startup. */}
  }
  function start(){
    if(demoMode||workspaceState?.access?.restricted&&!workspaceState.access.canEditDelivery)return;
    const button=document.querySelector('#app .top [data-inbox]');
    if(button)button.hidden=!!workspaceState.access?.restricted;
    void badges();
    if(started)return;
    started=true;
    document.addEventListener('visibilitychange',badges);
    globalThis.setInterval?.(badges,60000);
  }
  function message(text,failed=false){
    const box=modal.querySelector('[role=status]');
    box.textContent=text;box.classList.toggle('pi-error',failed);
  }
  const body=()=>modal.querySelector('.pi-body');
  const action=(code,text,style='outline')=>'<button type="button" class="'+style+'" data-pi="'+code+'">'+text+'</button>';
  function card(item){
    const {id,title,demandId,values,current,status,label,source,history}=item;
    const pending=status==='pending'||status==='stale',stale=status==='stale';
    const before=pending?current:item.before;
    const author=source.kind==='workspace'?source.authorRef:'来源标识 '+source.authorRef.slice(0,8);
    const range=v=>[v.planStart||'未定',v.planEnd||'未定'].join(' 至 ');
    const diff=([field,name])=>'<div><span>'+name+'</span><span>'+esc(before[field]||'未定')+'</span><span>→</span><strong>'+
      esc(values[field])+'</strong></div>';
    return '<article data-suggestion="'+id+'"><header><div><small>AD-'+demandId+' · '+esc(label)+' · '+time(source.occurredAt||item.createdAt)+'</small>'+
      '<h3>'+esc(title)+'</h3></div><span class="pi-tag" data-state="'+status+'">'+names[status]+'</span></header>'+
      (stale?'<p class="pi-warning">需求已修改，下面显示最新排期。请重新核对并生成预览。</p>':'')+
      '<div class="pi-diff"><div><span>研发排期</span><span>'+(pending?'当前':'原排期')+'</span><span></span><span>'+(status==='approved'?'确认后':'建议')+'</span></div>'+
      [['planStart','开始日'],['planEnd','结束日']].map(diff).join('')+'</div>'+
      '<details><summary>'+esc(pending?'有效至 '+time(item.expiresAt):item.decidedBy?item.decidedBy+' · '+time(item.decidedAt):names[status])+
      ' · 记录'+(history.length?' · 调整 '+history.length+' 次':'')+'</summary><p>'+esc(author)+' · 预览 v'+item.version+' · 需求 '+esc(item.demandVersion)+
      (item.resultVersion?' → '+esc(item.resultVersion):'')+'</p><p>建议编号 '+esc(id)+'</p>'+
      (source.messageRef?'<p>消息引用 '+esc(source.messageRef)+'</p>':'')+
      history.map(h=>'<p>v'+h.version+' · '+esc(range(h.values))+' · '+esc(h.by)+' 于 '+time(h.at)+' 调整</p>').join('')+'</details>'+
      '<footer>'+(!workspaceState.access?.restricted?action('detail','查看需求','scene-link'):'')+
      (pending?action('reject','忽略','scene-link')+action('revise',stale?'核对排期':'调整日期',stale?'primary':'outline')+
        (stale?'':action('approve','确认更新排期','primary')):'')+'</footer></article>';
  }
  function tabs(){
    for(const btn of modal.querySelectorAll('[data-tab]'))btn.setAttribute('aria-pressed',String(tab===btn.dataset.tab));
    modal.querySelector('[data-pi="create"]').hidden=tab!=='pending'||!targets().length;
  }
  async function load(note=''){
    const ticket=++sequence;
    tabs();message(note);body().innerHTML='<p>正在读取…</p>';
    if(tab==='settings'){
      const data=await api('connectors');
      if(ticket!==sequence)return;
      apps=data.connectors;
      body().innerHTML='<p>仅接收研发排期建议。停用后，原有未处理建议立即失效，重新启用也不会恢复。</p>'+
        (apps.map((app,i)=>'<article><header><h3>'+esc(app.label)+'</h3><span class="pi-tag">'+(app.enabled?'已启用':'未启用')+'</span></header>'+
          '<p>授权需求 '+esc(app.demandIds.map(id=>'AD-'+id).join('、'))+'</p><p>最近收到建议 '+(app.lastReceived?time(app.lastReceived):'暂无记录')+'</p>'+
          '<footer><button type="button" class="outline" data-app="'+i+'">'+(app.enabled?'停用接入':'启用接入')+'</button></footer></article>').join('')||
          '<article><h3>尚未登记应用</h3><p>部署方可通过 FLOWDESK_AGENT_CONNECTORS 登记如流机器人或公司 Agent，限定公司与需求。密钥仅在部署侧保存。</p></article>');
      return;
    }
    const data=await api('suggestions?view='+tab+'&page='+page+(filter?'&demandId='+filter:''));
    if(ticket!==sequence)return;
    items=data.items;
    if(page>1&&!items.length){page--;return load(note);}
    body().innerHTML=(filter?'<div class="pi-line"><strong>AD-'+filter+'</strong>'+action('all','查看全部需求','scene-link')+'</div>':'')+
      '<p>只调整计划研发日期。需求状态、实际上线、实验分组和流量保持不变。时间为北京时间。</p>'+
      (items.map(card).join('')||'<div class="pi-empty"><strong>'+(tab==='history'?'暂无处理记录':'暂无待确认的排期')+'</strong>'+
        (tab==='pending'?'<p>接入应用后，符合条件的建议会出现在这里。也可以直接填写或粘贴排期。</p>':'')+'</div>')+
      (data.count>20?'<div class="pi-line">'+(page>1?action('prev','上一页'):'')+'<span>'+page+' / '+Math.ceil(data.count/20)+'</span>'+
        (page*20<data.count?action('next','下一页'):'')+'</div>':'');
    body().scrollTop=0;
  }
  function edit(item){
    ++sequence;message('');tab='pending';tabs();
    const id=item?.demandId||filter,values=item?.values||{};
    const options=targets().filter(r=>!id||String(r.id)===id).map(r=>'<option value="'+r.id+'">AD-'+r.id+' · '+esc(r.title)+'</option>');
    if(!options.length){message('项目已变化，请刷新工作台',true);return;}
    body().innerHTML='<form><h3>'+(item?'调整建议':'提出研发排期')+'</h3><label>需求<select name="target">'+
      (id?'':'<option value="">请选择需求</option>')+options.join('')+'</select></label>'+
      '<label>粘贴排期（可选）<input name="paste" maxlength="500" autocomplete="off" placeholder="研发排期 12 月 22 日至 24 日"></label>'+
      '<p>粘贴后自动填入日期，原文不会上传。省略年份按北京时间当年解析。</p>'+
      '<div class="pi-fields"><label>研发开始日<input type="date" required name="planStart" value="'+esc(values.planStart||'')+'"></label>'+
      '<label>研发结束日<input type="date" required name="planEnd" value="'+esc(values.planEnd||'')+'"></label></div>'+
      '<footer>'+action('cancel','返回')+'<button class="primary">生成待确认预览</button></footer></form>';
    const form=body().querySelector('form'),fields=form.elements;
    const fill=()=>{
      const r=targets().find(row=>String(row.id)===fields.target.value);
      fields.planStart.value=r?.planStart||'';fields.planEnd.value=r?.planEnd||'';fields.paste.value='';
    };
    if(!item)fill();
    fields.target.onchange=fill;
    fields.paste.oninput=()=>{
      const value=fields.paste.value;
      if(!value){message('');return;}
      const parsed=FlowScheduleIntent(value,{demandId:fields.target.value,occurredAt:Date.now()});
      if(!parsed||!options.length||!Array.from(fields.target.options).some(o=>o.value===parsed.target.demandId)){
        message('未匹配当前需求或日期，请检查编号和日期，或直接填写。',true);return;
      }
      fields.target.value=parsed.target.demandId;fields.planStart.value=parsed.values.planStart;fields.planEnd.value=parsed.values.planEnd;
      message('已识别日期，请核对后生成预览。');
    };
    let key,signature;
    form.onsubmit=e=>{
      e.preventDefault();
      void run(async()=>{
        const values={planStart:fields.planStart.value,planEnd:fields.planEnd.value},demandId=fields.target.value;
        if(!demandId)throw Error('请选择需求');
        const next=JSON.stringify([values,demandId]);
        if(signature!==next){key=activityUuid();signature=next;}
        const result=item?await api('suggestions/'+item.id+'/revise',{version:item.version,demandVersion:item.currentVersion,values}):
          await api('suggestions',{schemaVersion:1,eventId:key,action:'schedule.update',evidenceType:'plan',target:{demandId},values});
        filter=demandId;page=1;void badges();
        items=[result];body().innerHTML='<p>仅更新这两项计划日期。确认前不会修改需求。</p>'+card(result)+action('cancel','返回列表','scene-link');
        message('预览已保存，等待确认。');
      });
    };
  }

  async function sync(){
    const old=workspaceState,revision=old.revision;
    const state=await workspaceRequest('GET',undefined,old.access.restricted?'':old.projection||'work');
    if(databaseBusy||old!==workspaceState||revision!==old.revision)throw Error();
    workspaceState=state;
    if(state.access.restricted){renderMemberWorkspace(state);return;}
    if(browserReportStorage())restoreBrowserReportSnapshots();
    updateRowsFromDatabase();render();
    if(dialog.open&&dialog.querySelector('.request-detail'))details(activeId);
    else if(dialog.open&&dialog.querySelector('.pp-list'))dialog.close();
  }
  async function run(task){
    if(busy)return;
    busy=true;modal.setAttribute('aria-busy','true');
    try{await task();}
    catch(error){message(error.message,true);}
    finally{busy=false;modal.removeAttribute('aria-busy');}
  }
  async function click(button){
    const action=button.dataset.pi,app=apps[+button.dataset.app];
    if(app&&tab==='settings'){
      if(app.enabled&&!confirm('停用后，该来源待确认的建议将全部失效。继续停用？'))return;
      await api('connectors',{connector:app.id,generation:app.generation,enabled:!app.enabled});
      void badges();return load('接入状态已更新。');
    }
    if(button.dataset.tab){tab=button.dataset.tab;page=1;return load();}
    if(action==='create')return edit();
    if(['prev','next','cancel','all','refresh'].includes(action)){
      if(action==='all'){filter='';page=1;}
      if(action==='prev')page--;
      if(action==='next')page++;
      void badges();return load();
    }
    const item=items.find(i=>i.id===button.closest('[data-suggestion]')?.dataset.suggestion);
    if(!item)return;
    if(action==='revise')return edit(item);
    if(action==='detail'){
      await loadFullWorkspace();
      if(!workspaceState.access.restricted){modal.close();details(Number(item.demandId));}
    }
    if(action==='approve'||action==='reject'){
      if(databaseBusy||pendingWorkspaceMutation)throw Error('工作区尚有未保存的修改，请先处理。');
      await api('suggestions/'+item.id+'/decision',{version:item.version,decision:action});
      let note='已忽略建议，需求未修改。';
      if(action==='approve'){
        note='AD-'+item.demandId+' 排期已更新，记录已保存。';
        try{await sync();}catch{note='排期已保存，请刷新工作台查看最新排期。';}
      }
      void badges();await load(note);
    }
  }
  function open(id,settings){
    if(demoMode||busy)return;
    if(!modal){
      modal=document.createElement('dialog');modal.id='project-inbox';modal.setAttribute('aria-labelledby','pi-title');
      document.body.append(modal);
      modal.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
      modal.onclick=e=>{
        const button=e.target.closest('button[type=button]');
        if(!button||busy)return;
        if(button.hasAttribute('data-dismiss')){modal.close();return;}
        void run(()=>click(button));
      };
    }
    filter=id||'';tab=settings?'settings':'pending';page=1;
    modal.innerHTML='<header><h2 id="pi-title">排期建议</h2><button type="button" class="iconbtn" data-dismiss aria-label="关闭排期建议">'+icon('close')+'</button></header>'+
      '<nav><button type="button" data-tab="pending">待确认</button><button type="button" data-tab="history">处理记录</button>'+
      (canUseWorkAssistant()?'<button type="button" data-tab="settings">接入管理</button>':'')+
      action('refresh','刷新','scene-link')+action('create','提建议','outline')+'</nav>'+
      '<div role="status"></div><div class="pi-body"></div>';
    modal.showModal();void run(()=>load());
  }
  document.addEventListener('click',e=>{
    const button=e.target.closest?.('[data-inbox],[data-inbox-settings]');
    if(button)open(button.dataset.inbox,button.hasAttribute('data-inbox-settings'));
  });
  return {start,launch};
})();

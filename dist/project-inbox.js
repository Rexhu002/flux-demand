'use strict';
globalThis.ProjectInbox=(()=>{
  let modal,counts={},total=0,filter='',tab='',page=1,items=[],apps=[],busy=false,sequence=0,started=false;
  let rehearsal,chat,prefill='',receipt='';
  const unavailable=()=>globalThis.FlowPublicDemo&&!demoMode||demoMode&&(!canUseWorkAssistant()||workspaceState?.access?.restricted);
  const canChat=()=>!unavailable()&&canUseWorkAssistant()&&!workspaceState.access.restricted;
  const names={pending:'待确认',stale:'需要复核',approved:'已更新',rejected:'已忽略',revoked:'来源已停用',expired:'已过期'};
  const time=stamp=>stamp?new Date(stamp).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}):'—';
  const eligible=row=>row&&!row.archived&&(row.state!=='已结束'||!workspaceState.access?.restricted)&&row.visibility!=='private'&&(!workspaceState.access?.restricted||row.canEditDelivery);
  const targets=()=>workspaceState.records.demands.filter(eligible);
  const marker=n=>n?' <b>'+n+'</b>':'';
  const labelForProject=()=>typeof projectEdition!=='undefined'&&projectEdition?'本项目待确认':'待确认';
  function launch(row,compact=false){
    if(unavailable()||!eligible(row))return '';
    const n=counts[row.id]||0;
    const ask=!compact&&canChat()?'<button type="button" class="outline" data-agent-chat="'+row.id+'">问助理</button>':'';
    return ask+'<button type="button" class="'+(compact?'scene-link':'outline')+'" data-inbox="'+row.id+'" '+
      (compact?'data-compact '+(!n?'hidden':''):'')+'>'+(n?labelForProject()+marker(n):'项目建议')+'</button>';
  }
  async function api(route,body){
    if(unavailable())throw Error('当前空间不可用');
    if(demoMode){
      rehearsal??=FlowRehearsal({rows:targets,readStatus:async(id,reference)=>{
        const row=rows.find(r=>String(r.id)===id);
        if(!eligible(row)||!canChat()||!globalThis.FlowMemoryStore)return false;
        const [batch]=await FlowMemoryStore.attention([row]);
        return !!batch?.items&&ProjectFocus.statusMatches(row,activeSegment(row),batch.items,reference);
      },save:demands=>writeCollections({demands:
        workspaceState.records.demands.map(r=>demands.find(x=>x.id===r.id)||r)}),today:reportToday()});
      return rehearsal(route,body);
    }
    const url=new URL('/api/agent/v1/'+route,location.origin);
    url.searchParams.set('company',companyId);
    const response=await fetch(url,{cache:'no-store',credentials:'same-origin',method:body?'POST':'GET',
      ...(body?{headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
    const data=await response.json().catch(()=>({error:'请检查登录状态后重试'}));
    if(!response.ok||data.error)throw Object.assign(Error(data.error||'请求失败，请重试'),{status:response.status});
    return data;
  }
  let poll=0,topics={},topicKey='',topicVersion='';
  function publishTopics(key,value){
    const next=JSON.stringify(value);
    if(key===topicKey&&next===topicVersion)return;
    topicKey=key;topics=value;topicVersion=next;
    document.dispatchEvent(new CustomEvent('project-topics-changed'));
  }
  async function badges(){
    if(unavailable()||document.hidden||!workspaceState||workspaceState.access?.restricted&&!workspaceState.access.canEditDelivery)return;
    const check=++poll;
    const key=typeof projectEdition!=='undefined'&&projectEdition&&!workspaceState.access.restricted&&globalThis.ProjectSpace?.userKey();
    try{
      const data=await api('suggestions?view=counts'+(key?'&topics=1':''));
      if(check!==poll||!data.counts||key&&key!==ProjectSpace.userKey())return;
      counts=data.counts;total=data.count;
      if(key)publishTopics(key,data.topics||{});
      const pending=modal?.querySelector('[data-tab=pending]');
      if(pending)pending.innerHTML='待确认'+marker(total);
      for(const button of document.querySelectorAll('[data-inbox]')){
        const id=button.dataset.inbox,n=id?counts[id]:total;
        button.hidden=button.hasAttribute('data-compact')&&!n;
        button.innerHTML=id?(n?labelForProject()+marker(n):'项目建议'):icon('check')+'<span>待确认</span>'+marker(n);
        if(!id)button.setAttribute('aria-label','我的待确认 · '+total+' 项');
      }
    }catch{
      if(check===poll&&key&&key===ProjectSpace.userKey())publishTopics(key,null);
    }
  }
  function start(){
    if(unavailable()||workspaceState?.access?.restricted&&!workspaceState.access.canEditDelivery)return;
    const button=document.querySelector('#app .top [data-inbox]');
    if(button)button.hidden=!!workspaceState.access?.restricted;
    const ask=document.querySelector('#app .top [data-agent-chat]');
    if(ask)ask.hidden=!canChat();
    void badges();
    if(started)return;
    started=true;
    if(demoMode){
      const entry=new URLSearchParams(window.location?.search||'').get('inbox');
      if(entry==='ruliu'||entry==='chat')open('',{talk:entry==='chat'});
      return;
    }
    document.addEventListener('visibilitychange',badges);
    globalThis.setInterval?.(badges,60000);
  }
  function message(text,failed=false){
    const box=modal.querySelector('[role=status]');
    box.textContent=text;box.classList.toggle('pi-error',failed);
  }
  const body=()=>modal.querySelector('.pi-body');
  const action=(code,text,style='outline')=>'<button type="button" class="'+style+'" data-pi="'+code+'">'+text+'</button>';
  const kinds={'schedule.update':'研发排期','demand.status':'需求状态','experiment.groups':'SID 与计划流量'};
  const share=v=>v==null?'未填':v+'%';
  const currentStage=row=>({segment:(row?.segmentHistory?.length||0)+1,arms:row?.experimentArms||[]});
  function describe(kind,v){
    if(kind==='demand.status')return v.state+(v.externalEnd?' · 取数截至 '+v.externalEnd:'');
    if(kind==='experiment.groups')return '第 '+v.segment+' 段 · '+v.effectiveDate+' · '+v.changes.map(a=>
      [a.name,a.sid,a.share!=null?share(a.share):''].filter(Boolean).join(' ')).join('、')+(v.reason?' · '+v.reason:'');
    return [v.planStart||'未定',v.planEnd||'未定'].join(' 至 ');
  }
  function diffTable(item,before,pending){
    const {action:kind,values:v}=item;
    const cell=(name,a,b)=>'<div><span>'+esc(name)+'</span><span>'+esc(a||'未定')+'</span><span>→</span><strong>'+esc(b||'未定')+'</strong></div>';
    let changes='',notice='';
    if(kind==='demand.status'){
      changes=cell('需求状态',before.state,v.state);
      if(v.state==='已结束'&&before.linked){
        changes+=cell('取数截至',before.externalEnd,v.externalEnd||'待补充');
        notice='含截止日，缺失数据可能继续补查。';
      }else if(before.state==='已结束')notice='重新打开需求将清除外部取数截止日，可能恢复取数。';
      else notice='仅修改工作台状态，不代表实验已经在投放平台生效。';
    }else if(kind==='experiment.groups'){
      for(const c of v.changes){
        const arm=before.arms.find(a=>a.name===c.name);
        if(c.sid!==undefined)changes+=cell(c.name+' · SID',arm?.sid,c.sid);
        if(c.share!==undefined)changes+=cell(c.name+' · 流量',share(arm?.share),share(c.share));
      }
      notice='第 '+v.segment+' 段 → 第 '+(v.segment+1)+' 段 · '+v.effectiveDate+' 切换，'+
        FlowSegmentModel.sidNextDay(v.effectiveDate)+' 起统计。旧段保留，新段可能触发外部取数，不会调整线上流量。'+(v.reason?' 原因：'+v.reason:'');
    }else changes=cell('开始日',before.planStart,v.planStart)+cell('结束日',before.planEnd,v.planEnd);
    return '<div class="pi-diff"><div><span>'+esc(kinds[kind])+'</span><span>'+(pending?'当前':'变更前')+'</span><span></span><span>'+
      (item.status==='approved'?'确认后':'建议')+'</span></div>'+changes+'</div>'+(notice?'<p>'+esc(notice)+'</p>':'');
  }
  function card(item){
    const {id,title,demandId,values,current,status,label,source,history,action:kind}=item;
    const pending=status==='pending'||status==='stale',stale=status==='stale';
    const before=pending?current:item.before;
    const author=source.kind==='workspace'?source.authorRef:'来源标识 '+source.authorRef.slice(0,8);
    const group=kind==='experiment.groups',schedule=kind==='schedule.update';
    const moved=group&&before.segment!==values.segment;
    const changed=item.memoryStatus==='changed',memory=source.memory;
    const original=history[0]?.values?.state;
    const linked=memory&&typeof projectEdition!=='undefined'&&projectEdition;
    const blocked=changed||moved||pending&&stale&&group&&values.changes.some(c=>!before.arms.some(a=>a.name===c.name));
    const missing=group&&!values.reason?'补充原因':values.state==='已结束'&&before.linked&&!values.externalEnd?'补充取数截止日':'';
    const editLabel=missing||(stale?'核对变更':schedule?'调整日期':'调整建议');
    const confirmLabel=schedule?'确认更新排期':group?'确认切换分段':'确认更新状态';
    return '<article data-suggestion="'+id+'"><header><div><small>AD-'+demandId+' · '+esc(label)+' · '+time(source.occurredAt||item.createdAt)+'</small>'+
      '<h3>'+esc(title)+'</h3></div><span class="pi-tag" data-state="'+(changed?'stale':status)+'">'+(changed?'依据已变化':names[status])+'</span></header>'+
      (demoMode&&source.quote?'<blockquote><b>'+esc(source.authorRef)+'</b>'+esc(source.quote)+'</blockquote>':'')+
      (memory?'<p class="pi-reference">'+(linked?action('source','查看手记 v'+esc(memory.version),'scene-link'):'项目手记 v'+esc(memory.version))+
        (original&&original!==values.state?'原建议「'+esc(original)+'」，目标已由人工调整。':pending&&!changed?'确认时将再次核对依据。':'')+'</p>':'')+
      (changed?'<p class="pi-warning">这条建议已不能确认。忽略后，可按最新手记重新提出。</p>':
        stale?'<p class="pi-warning">'+(blocked?'当前分段或组名已变化，请忽略旧建议并重新提出。':'需求已修改，请核对最新值后生成新预览。')+'</p>':'')+
      diffTable(item,blocked?item.before:before,pending&&!blocked)+
      '<details><summary>'+esc(pending?'有效至 '+time(item.expiresAt):item.decidedBy?item.decidedBy+' · '+time(item.decidedAt):names[status])+
      ' · 记录'+(history.length?' · 调整 '+history.length+' 次':'')+'</summary><p>'+esc(author)+' · 预览 v'+item.version+' · 需求 '+esc(item.demandVersion)+
      (item.resultVersion?' → '+esc(item.resultVersion):'')+'</p><p>建议编号 '+esc(id)+'</p>'+
      (source.messageRef?'<p>消息引用 '+esc(source.messageRef)+'</p>':'')+
      history.map(h=>'<p>v'+h.version+' · '+esc(describe(kind,h.values))+' · '+esc(h.by)+' 于 '+time(h.at)+' 调整</p>').join('')+'</details>'+
      '<footer>'+(!workspaceState.access?.restricted?action('detail',linked?'打开项目':'查看需求','scene-link'):'')+
      (pending?action('reject','忽略','scene-link')+(blocked?'':action('revise',editLabel,stale||missing?'primary':'outline')+
        (stale||missing?'':action('approve',confirmLabel,'primary'))):'')+'</footer></article>';
  }
  function tabs(){
    for(const btn of modal.querySelectorAll('[data-tab]'))btn.setAttribute('aria-pressed',String(tab===btn.dataset.tab));
    modal.querySelector('[data-pi=refresh]').hidden=tab==='chat';
    modal.classList.toggle('pi-chat',tab==='chat');
    modal.querySelector('[data-pi="create"]').hidden=tab!=='pending'||!targets().length;
  }
  async function propose(input,eventId){
    const result=await api('suggestions',{schemaVersion:1,eventId,...input});
    void badges();
    return ()=>{
      filter=result.demandId;page=1;tab='pending';tabs();items=[result];
      message('已生成预览，核对后才会更新。');
      body().innerHTML=card(result)+action('all','查看全部待确认','scene-link');
    };
  }
  async function load(note=''){
    const ticket=++sequence;
    tabs();message(note);body().innerHTML='<p>正在读取…</p>';
    if(tab==='chat'&&canChat()){
      await loadFullWorkspace();
      if(ticket!==sequence)return;
      chat??=FlowProjectChat.session({host:body,targets,notice:message,
        pending:(id,history=false,focus='')=>run(async()=>{
          filter=id;tab=history?'history':'pending';receipt=history?focus:'';page=1;await load();
        }),
        propose:async input=>{
          if(busy)throw Error('正在处理，请稍后重试');
          busy=true;
          try{return await propose(input,activityUuid());}finally{busy=false;}
        }});
      chat.show(filter||undefined,prefill);prefill='';
      return;
    }
    chat?.cancel();
    if(tab==='settings'){
      const data=await api('connectors');
      if(ticket!==sequence)return;
      apps=data.connectors;
      body().innerHTML='<p>按需授权到具体需求。线索和变更需人工确认，回传分析只供查看。停用后，未处理的建议和线索将失效，分析会隐藏。</p>'+
        (apps.map((app,i)=>'<article><header><h3>'+esc(app.label)+'</h3><span class="pi-tag">'+(app.enabled?'已启用':'未启用')+'</span></header>'+
          '<p>权限 '+app.actions.map(a=>esc(({'memory.propose':'提交线索','project.context.read':'读取项目与分组','project.review.read':'读取复核覆盖','project.analysis.read':'读取项目内各应用的分析和历史','project.sid.read':'读取 SID','project.materials.read':'读取 PRD 链接与文档目录','project.materials.record':'登记 PRD 阅读回执','project.materials.summary':'读取项目内获准 PRD 摘要','project.memory.read':'读取近期共享手记','project.memory.lookup':'按编号和版本查询当前共享手记','project.lineage.read':'读取已授权的上期项目和引用索引','project.handover.read':'分页读取上期经验、未解事项和适用范围','project.impact.read':'追踪指定手记的跨期版本引用，含已结项项目','project.references.read':'读取已保存的实验报告范围和历史版本','project.corrections.preview':'为已结束项目匹配引用并生成订正候选','analysis.submit':'回传分析'})[a]||kinds[a]||a)).join('、')+'</p><p>授权需求 '+esc(app.demandIds.map(id=>'AD-'+id).join('、'))+'</p><p>最近收到 '+(app.lastReceived?time(app.lastReceived):'暂无记录')+'</p>'+
          '<footer><button type="button" class="outline" data-app="'+i+'">'+(app.enabled?'停用接入':'启用接入')+'</button></footer></article>').join('')||
          '<article><h3>尚未登记应用</h3><p>部署方可通过 FLOWDESK_AGENT_CONNECTORS 登记如流机器人或公司 Agent，限定公司与需求。密钥仅在部署侧保存。</p></article>');
      return;
    }
    if(tab==='history'&&receipt&&filter){
      const back=action('history','查看本项目全部处理记录','scene-link'),key=ProjectSpace.userKey();
      items=[];
      const item=await api('suggestions/'+encodeURIComponent(receipt)).catch(()=>null);
      if(ticket!==sequence||key!==ProjectSpace.userKey()||!modal.open)return;
      if(!item||item.id!==receipt||String(item.demandId)!==filter||item.action!=='demand.status'||item.status!=='approved'||
         !targets().some(r=>String(r.id)===filter)){
        body().innerHTML='<p>这次确认已不可见，请重新核对。</p>'+back;return;
      }
      items=[item];body().innerHTML=card(item)+back;
      return;
    }
    const data=await api('suggestions?view='+tab+'&page='+page+(filter?'&demandId='+filter:''));
    if(ticket!==sequence)return;
    items=data.items;
    if(page>1&&!items.length){page--;return load(note);}
    body().innerHTML=(filter?'<div class="pi-line"><strong>AD-'+filter+'</strong>'+action('all','查看全部需求','scene-link')+'</div>':'')+
      (demoMode?'<p>如流消息为模拟示例。确认只更新本页，刷新浏览器即可重新体验。</p>':'<p>确认后更新工作台记录。不会直接更改线上投放。时间为北京时间。</p>')+
      (items.map(card).join('')||'<div class="pi-empty"><strong>'+(tab==='history'?'暂无处理记录':'暂无待确认的建议')+'</strong>'+
        (tab==='pending'?'<p>接入应用后，符合条件的建议会出现在这里。也可以直接填写或粘贴变更。</p>':'')+'</div>')+
      (data.count>20?'<div class="pi-line">'+(page>1?action('prev','上一页'):'')+'<span>'+page+' / '+Math.ceil(data.count/20)+'</span>'+
        (page*20<data.count?action('next','下一页'):'')+'</div>':'');
    body().scrollTop=0;
  }
  function edit(item){
    ++sequence;message('');tab='pending';tabs();
    const id=item?.demandId||filter,available=workspaceState.access.restricted?['schedule.update']:Object.keys(kinds);
    const options=targets().filter(r=>!id||String(r.id)===id).map(r=>'<option value="'+r.id+'">AD-'+r.id+' · '+esc(r.title)+'</option>');
    if(!options.length){message('项目已变化，请刷新工作台',true);return;}
    body().innerHTML='<form><h3>'+(item?'调整建议':'提出变更')+'</h3><label>需求<select name="target">'+
      (id?'':'<option value="">请选择需求</option>')+options.join('')+'</select></label>'+
      '<label>变更内容<select name="kind" '+(item?'disabled':'')+'>'+available.map(k=>'<option value="'+k+'">'+kinds[k]+'</option>').join('')+'</select></label>'+
      '<label>粘贴消息（可选）<input name="paste" maxlength="1000" autocomplete="off"></label>'+
      '<p>在浏览器内识别，原文不上传。排期省略年份时按北京时间当年解析。</p><div class="pi-edit"></div>'+
      '<footer>'+action('cancel','返回')+'<button class="primary">生成待确认预览</button></footer></form>';
    const form=body().querySelector('form'),fields=form.elements,panel=form.querySelector('.pi-edit');
    const selected=()=>targets().find(r=>String(r.id)===fields.target.value);
    const date=(name,label,value)=>'<label>'+label+'<input type="date" required name="'+name+'" value="'+esc(value||'')+'"></label>';
    const stage=()=>item?.current||currentStage(selected());
    function fill(v={}){
      const row=selected(),kind=fields.kind.value;
      if(kind==='demand.status'){
        fields.paste.placeholder='状态改为开发中';
        const state=v.state||item?.current.state||row?.state;
        panel.innerHTML='<label>新状态<select name="state">'+FlowProjectStates.map(s=>'<option '+(s===state?'selected':'')+'>'+s+'</option>').join('')+'</select></label><div data-cut></div>';
        const cut=()=>{
          const closing=fields.state.value==='已结束'&&(item?item.current.linked:row&&hasLinkedExperiment(row));
          panel.querySelector('[data-cut]').innerHTML=closing?date('externalEnd','外部取数截止日（含当天）',v.externalEnd||row?.externalEnd||row?.expEnd||reportToday())+
            '<p>此日期前已缺失的数据仍可能补查。</p>':'';
        };
        fields.state.onchange=cut;cut();
      }else if(kind==='experiment.groups'){
        const {segment,arms}=stage();
        fields.paste.placeholder='第'+segment+'段 '+reportToday()+' 实验组 SID=b1,b2 流量=20% 原因 调整分流';
        if(!arms.length){panel.innerHTML='<p>'+(row?'该需求尚未设置实验分组，请先打开实验配置。':'请先选择已配置实验分组的需求。')+'</p>';return;}
        panel.innerHTML='<p>当前第 '+segment+' 段。变更 SID 或计划占比会封存旧段，切换当天不计入统计。</p>'+
          arms.map((arm,i)=>{
            const a=v.changes?.find(c=>c.name===arm.name)||{};
            return '<div class="pi-fields">'+
              '<label>'+esc(arm.name)+' · SID<input name="sid'+i+'" required maxlength="240" value="'+esc(a.sid??arm.sid)+'"></label>'+
              '<label>计划流量（%）<input name="share'+i+'" type="number" min="0" max="100" step="any" value="'+esc(a.share??arm.share??'')+'"></label></div>';
          }).join('')+date('effectiveDate','切换日（北京时间）',v.effectiveDate||reportToday())+
          '<label>调整原因<input name="reason" required maxlength="200" value="'+esc(v.reason||'')+'"></label>';
        fields.effectiveDate.max=reportToday();
      }else{
        fields.paste.placeholder='研发排期 12 月 22 日至 24 日';
        const plan=item?.current||row||{};
        panel.innerHTML='<div class="pi-fields">'+date('planStart','研发开始日',v.planStart||plan.planStart)+date('planEnd','研发结束日',v.planEnd||plan.planEnd)+'</div>';
      }
    }
    if(item)fields.kind.value=item.action;
    if(!item&&selected()?.state==='已结束')fields.kind.value='demand.status';
    fill(item?.values);
    fields.target.onchange=fields.kind.onchange=()=>{fields.paste.value='';fields.paste.setCustomValidity('');message('');fill();};
    fields.paste.oninput=()=>{
      const value=fields.paste.value;fields.paste.setCustomValidity('');
      if(!value){message('');return;}
      const parsed=FlowProjectIntent(value,{demandId:fields.target.value,occurredAt:Date.now()});
      const row=parsed&&targets().find(r=>String(r.id)===parsed.target.demandId);
      const stageNow=item?.current||currentStage(row);
      if(!row||!available.includes(parsed.action)||item&&item.action!==parsed.action||
        parsed.action==='experiment.groups'&&(stageNow.segment!==parsed.values.segment||
          parsed.values.changes.some(c=>stageNow.arms.filter(a=>a.name===c.name).length!==1))){
        const msg='需求、动作、分段或格式未匹配，请修改或清空消息后手动填写。';
        fields.paste.setCustomValidity(msg);message(msg,true);return;
      }
      fields.target.value=parsed.target.demandId;fields.kind.value=parsed.action;fill(parsed.values);
      message('已识别'+kinds[parsed.action]+'，请核对后生成预览。');
    };
    function read(kind){
      if(kind==='demand.status')return {state:fields.state.value,...(fields.externalEnd?{externalEnd:fields.externalEnd.value}:{})};
      if(kind==='experiment.groups'){
        const {segment,arms}=stage(),changes=[];
        if(!arms.length)throw Error('请先设置实验分组');
        arms.forEach((a,i)=>{
          const sid=fields['sid'+i].value.trim(),value=fields['share'+i].value;
          const change={name:a.name};
          if(sid!==a.sid)change.sid=sid;
          if(value===''&&a.share!=null)throw Error('已填写的计划占比不能通过建议清空');
          if(value!==''&&Number(value)!==a.share)change.share=Number(value);
          if(Object.keys(change).length>1)changes.push(change);
        });
        if(!changes.length)throw Error('请修改至少一组的 SID 或计划流量');
        return {segment,effectiveDate:fields.effectiveDate.value,changes,reason:fields.reason.value.trim()};
      }
      return {planStart:fields.planStart.value,planEnd:fields.planEnd.value};
    }
    let key,signature;
    form.onsubmit=e=>{
      e.preventDefault();
      void run(async()=>{
        const demandId=fields.target.value,kind=fields.kind.value;
        if(!demandId)throw Error('请选择需求');
        const values=read(kind);
        const next=JSON.stringify([kind,values,demandId]);
        if(signature!==next){key=activityUuid();signature=next;}
        const result=item?await updateSuggestion(item,'revise',{version:item.version,demandVersion:item.currentVersion,values}):
          await api('suggestions',{schemaVersion:1,eventId:key,action:kind,evidenceType:kind==='schedule.update'?'plan':'statement',target:{demandId},values});
        filter=demandId;page=1;void badges();
        items=[result];body().innerHTML='<p>请核对变更范围。确认前不会修改需求。</p>'+card(result)+action('cancel','返回列表','scene-link');
        message('预览已保存，等待确认。');
      });
    };
  }
  async function sync(){
    const old=workspaceState,revision=old.revision;
    const state=demoMode?old:await workspaceRequest('GET',undefined,old.access.restricted?'':old.projection||'work');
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
  async function updateSuggestion(item,operation,payload){
    try{return await api('suggestions/'+item.id+'/'+operation,payload);}
    catch(error){
      // The author may have withdrawn their note on another device since
      // this preview opened. Remove stale controls without a second click.
      if(item.source?.memory&&error.status===409)await load();
      throw error;
    }
  }
  async function click(button){
    const action=button.dataset.pi,app=apps[+button.dataset.app];
    if(app&&tab==='settings'){
      if(app.enabled&&!confirm('停用后，该来源待处理的建议和线索将失效。'+(app.actions.includes('analysis.submit')?'已回传的分析会隐藏。用原授权重新启用后，可在历史中回看。':'')+'继续停用？'))return;
      await api('connectors',{connector:app.id,generation:app.generation,enabled:!app.enabled});
      void badges();return load('接入状态已更新。');
    }
    if(button.dataset.tab){if(tab==='chat')filter='';tab=button.dataset.tab;page=1;receipt='';return load();}
    if(action==='history'){receipt='';page=1;return load();}
    if(action==='create'){await loadFullWorkspace();return edit();}
    if(['prev','next','cancel','all','refresh'].includes(action)){
      if(action==='all'){filter='';page=1;}
      if(action==='prev')page--;
      if(action==='next')page++;
      void badges();return load();
    }
    const item=items.find(i=>i.id===button.closest('[data-suggestion]')?.dataset.suggestion);
    if(!item)return;
    if(action==='source'&&item.source.memory&&typeof projectEdition!=='undefined'&&projectEdition){
      const row=rows.find(r=>String(r.id)===item.demandId);
      if(!eligible(row)||workspaceState.access.restricted)throw Error('请重新选择当前项目。');
      const {id,version}=item.source.memory;
      const path=ProjectSpace.path(row,'memory',id,version);
      modal.close();
      if(location.hash===path)ProjectSpace.render();else location.hash=path;
      return;
    }
    if(action==='revise')return edit(item);
    if(action==='detail'){
      await loadFullWorkspace();
      if(item.source.memory&&typeof projectEdition!=='undefined'&&projectEdition&&!workspaceState.access.restricted){
        const row=rows.find(r=>String(r.id)===item.demandId);
        if(!eligible(row))throw Error('请重新选择当前项目。');
        modal.close();location.hash=ProjectSpace.path(row);return;
      }
      if(!workspaceState.access.restricted){modal.close();details(Number(item.demandId));}
    }
    if(action==='approve'||action==='reject'){
      if(databaseBusy||pendingWorkspaceMutation)throw Error('工作区尚有未保存的修改，请先处理。');
      await updateSuggestion(item,'decision',{version:item.version,decision:action});
      let note='已忽略建议，需求未修改。';
      if(action==='approve'){
        note='AD-'+item.demandId+' '+(item.action==='schedule.update'?'排期':kinds[item.action])+'已更新，记录已保存。';
        try{
          await sync();
          if(!demoMode&&item.action!=='schedule.update')emitExperimentRefresh({company:companyId,demandId:item.demandId,reason:'config'});
        }catch{note='变更已保存，请刷新工作台查看最新排期。';}
      }
      void badges();await load(note);
    }
  }
  async function evidence(row,{historyOnly=false,statusAt}={}){
    if(!eligible(row)||unavailable()||workspaceState.access.restricted)return {messages:[]};
    const key=ProjectSpace.userKey();
    const current=()=>key===ProjectSpace.userKey()&&eligible(row);
    const list=(view,times)=>api('suggestions?view='+view+'&demandId='+row.id+(times?'&statusAt='+encodeURIComponent(times.join(',')):''));
    const project=(data,times)=>data.items.filter(m=>String(m.demandId)===String(row.id)&&
      (!times||m.status==='approved'&&m.action==='demand.status'&&times.includes(m.decidedAt))).map(m=>({
      id:m.id,demandId:m.demandId,status:m.status,statusText:m.memoryStatus==='changed'?'依据已变化，仅可忽略':names[m.status],label:m.label,
      at:m.decidedAt||m.createdAt,text:describe(m.action,m.values),transition:ProjectTransitions.receipt(m)
    }));
    const lists=await Promise.all((historyOnly?['history']:['pending','history']).map(view=>list(view,statusAt)));
    if(!current())return {messages:[]};
    const messages=lists.flatMap(data=>project(data,statusAt)),limited=lists.some(d=>d.count>d.items.length);
    if(limited&&historyOnly&&!statusAt&&canChat()){
      const stamps=ProjectTransitions.times(row,null,messages);
      if(stamps.length){
        const extra=await list('history',stamps).catch(error=>{
          if([401,403,404].includes(error.status))throw error;
          return null;
        });
        if(!current())return {messages:[]};
        const ids=new Set(messages.map(m=>m.id));
        if(extra&&extra.count<=extra.items.length)messages.push(...project(extra,stamps).filter(m=>!ids.has(m.id)));
      }
    }
    return {messages:statusAt&&limited?[]:messages,limited};
  }
  function open(id,{settings=false,talk=false,initial='',history=false,preview=null,focus=''}={}){
    if(unavailable()||busy)return;
    if(settings&&demoMode)return;
    if(!modal){
      modal=document.createElement('dialog');modal.id='project-inbox';modal.setAttribute('aria-labelledby','pi-title');
      document.body.append(modal);
      modal.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
      globalThis.addEventListener?.('hashchange',()=>{if(modal?.open&&!busy){chat?.cancel();modal.close();}});
      modal.onclick=e=>{
        const button=e.target.closest('button[type=button]');
        if(!button||busy||button.closest('.pc-shell'))return;
        if(button.hasAttribute('data-dismiss')){chat?.cancel();modal.close();return;}
        void run(()=>click(button));
      };
    }
    prefill=initial;receipt=history?focus:'';filter=id||'';tab=history?'history':settings?'settings':talk&&canChat()?'chat':'pending';page=1;
    modal.innerHTML='<header><h2 id="pi-title">项目助理</h2><button type="button" class="iconbtn" data-dismiss aria-label="关闭项目建议">'+icon('close')+'</button></header>'+
      '<nav>'+(canChat()?'<button type="button" data-tab="chat">对话</button>':'')+
      '<button type="button" data-tab="pending">待确认'+marker(total)+'</button><button type="button" data-tab="history">处理记录</button>'+
      (!demoMode&&canUseWorkAssistant()?'<button type="button" data-tab="settings">接入管理</button>':'')+
      action('refresh','刷新','scene-link')+action('create','提建议','outline')+'</nav>'+
      '<div role="status"></div><div class="pi-body"></div>';
    modal.onclose=()=>{chat?.cancel();prefill='';document.dispatchEvent(new CustomEvent('project-suggestions-closed'));};
    modal.showModal();
    if(preview){preview();return;}
    void run(()=>load());
  }
  document.addEventListener('click',e=>{
    const ask=e.target.closest?.('[data-agent-chat]');
    if(ask)return open(ask.dataset.agentChat,{talk:true});
    const button=e.target.closest?.('[data-inbox],[data-inbox-settings]');
    if(button)open(button.dataset.inbox,{settings:button.hasAttribute('data-inbox-settings')});
  });
  return {start,launch,evidence,canTalk:row=>canChat()&&eligible(row),
    topic:row=>eligible(row)&&!unavailable()&&topicKey===ProjectSpace.userKey()?topics?.[row.id]:null,
    topicsUnavailable:()=>!unavailable()&&topicKey===ProjectSpace.userKey()&&topics===null,
    refreshCounts:badges,
    async queue(row){
      if(!eligible(row)||unavailable()||workspaceState.access.restricted||!rows.includes(row))
        throw Error('当前项目无法读取待处理事项。');
      const key=ProjectSpace.userKey();
      const result=await api('suggestions?view=counts&topics=1&origins=1&demandId='+row.id);
      if(key!==ProjectSpace.userKey()||!rows.includes(row)||!result?.topics)
        throw Error('请刷新后重新核对待处理事项。');
      return result.topics[row.id]||{};
    },
    observations(row,id,body,origin){
      if(demoMode||!eligible(row)||!workspaceState.access?.managementRole||!rows.includes(row))throw Error('无法读取项目线索。');
      return id?api('observations/'+encodeURIComponent(id)+'/decision',body):
        api('observations?demandId='+row.id+(origin?'&origin='+encodeURIComponent(origin):''));
    },
    async suggest(row,text,eventId){
      if(!canChat()||!eligible(row)||busy||!rows.includes(row))throw Error('当前项目暂时无法提出建议。');
      const key=ProjectSpace.userKey();
      const {intent}=FlowProjectChat.resolve(text,[row],String(row.id),reportToday());
      if(!intent||intent.target.demandId!==String(row.id))throw Error('请先核对项目与变更内容。');
      busy=true;
      let preview;
      try{preview=await propose(intent,eventId);}finally{busy=false;}
      if(key!==ProjectSpace.userKey()||!rows.includes(row)||!canChat()||modal?.open||
        ProjectSpace.route(location.hash)?.[1]!==String(row.id))return;
      open(String(row.id),{preview});
    },
    compose:(row,evidence)=>open(String(row.id),{talk:true,initial:evidence}),
    show:(row,history=false,focus='')=>open(String(row.id),{history,focus})};

})();

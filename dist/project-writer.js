'use strict';
globalThis.ProjectWriter=(()=>{
  const templates={
    '方案':'## 背景与目标\n\n## 策略设计\n\n## 验证方式\n\n## 上线与回滚',
    '会议纪要':'## 讨论要点\n\n## 已确认事项\n\n## 待跟进',
    '实验分析':'## 对比范围\n\n## 实验数据\n\n## 观察与局限\n\n## 下一步',
    '笔记':''
  };
  const suffix=row=>'/documents/'+row.id;
  const route=(row,id)=>ProjectSpace.path(row,'docs',id);
  const draftKey=(row,id)=>ProjectSpace.userKey()+suffix(row)+'/draft/'+(id||'new');
  function getDraft(row,id){
    try{return JSON.parse(sessionStorage.getItem(draftKey(row,id))||'null');}catch{return null;}
  }
  function docs(row){
    if(!demoMode)return row.projectDocs||[];
    const saved=ProjectSpace.read(suffix(row),null);
    if(saved){try{ProjectDocs.validate(saved);return saved;}catch{return [];}}
    if(row.id!==1001)return [];
    return [{id:'sample-plan',kind:'方案',title:'推荐卡排序策略方案',version:1,updated:row.created,
      body:'## 背景与目标\n在周边推荐卡中评估不同排序策略对广告消耗的影响。\n## 实验设计\n- 基线沿用线上排序\n- 策略 B 调整竞价权重\n- 策略 C 优先选择素材\n## 验证方式\n按实验分段观察完整自然日，结合 CTR、深转化和 CPA 复核。'},
      {id:'sample-review',kind:'会议纪要',title:'排序策略分组复核',version:1,updated:row.updated,
        body:'## 待核对\n- 确认切换日前后的 SID 和分流计划\n- 检查各版位数据产出是否齐全\n- 在实验报告中保留本次比较的引用\n\n> 模拟会议记录。'}];
  }
  const newLink=r=>'<a class="outline" href="'+route(r,'new')+'">'+icon('plus')+' 新建文档</a>';
  function prd(row){
    const url=safeHttpUrl(row.prdUrl);
    return url?'<a class="vw-item" href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">'+icon('docs')+'<span>打开外部 PRD<small>外部链接 · 未读取正文</small></span></a>':'';
  }
  function item(row,d,current){
    return '<a class="vw-item" href="'+route(row,d.id)+'" '+(current?'aria-current="page"':'')+'>'+icon('docs')+'<span>'+esc(d.title)+
      '<small>'+d.kind+' · v'+d.version+' · '+esc(d.updated.slice(0,10))+(d.archived?' · 已归档':'')+(getDraft(row,d.id)?' · 有草稿':'')+'</small></span></a>';
  }
  function recent(row){
    return prd(row)+docs(row).filter(d=>!d.archived).slice(0,3).map(d=>item(row,d)).join('')+
      (row.archived||workspaceState.access?.publicReadOnly?'':newLink(row));
  }
  function selected(row,id){
    const list=docs(row);
    return id?list.find(d=>d.id===id):list.find(d=>!d.archived);
  }
  const act=(key,text,style='outline')=>'<button class="'+style+'" type="button" data-vw="'+key+'">'+text+'</button>';
  function article(d){
    return '<article class="vw-article"><h1>'+esc(d.title)+'</h1>'+ProjectDocs.markdown(d.body)+'</article>';
  }
  function reader(d,locked){
    return '<div class="vw-tools"><span>'+d.kind+' · v'+d.version+' · '+esc(d.updated.slice(0,10))+'</span><div>'+
      (d.previous?act('previous','上一版','v-link'):'')+act('download','下载 MD','v-link')+
      (!locked?act('archive',d.archived?'恢复文档':'归档','v-link')+(!d.archived?act('edit','编辑','primary'):''):'')+
      '</div></div>'+article(d);
  }
  function editor(row,d,draft){
    const value=draft||d||{kind:'方案',title:'',body:''};
    const ref=canQuote(row);
    return '<form class="vw-editor"><div class="vw-tools"><select name="kind" aria-label="文档类型">'+
      ProjectDocs.kinds.map(k=>'<option '+(k===value.kind?'selected':'')+'>'+k+'</option>').join('')+
      '</select><div>'+act('preview','预览','v-link')+act('cancel','取消','v-link')+'<button class="primary" type="submit">保存文档</button></div></div>'+
      '<input name="title" maxlength="100" placeholder="文档标题" aria-label="文档标题" value="'+esc(value.title)+'">'+
      '<div class="vw-insert">'+act('template','插入模板')+(projectProgress.canCopy(row)?act('summary','插入项目摘要'):'')+
      (ref?act('quote','插入最近实验引用'):'')+'</div>'+
      '<textarea name="body" aria-label="文档正文" maxlength="30000" placeholder="用 Markdown 记录方案、会议内容或实验结论…">'+esc(value.body)+'</textarea>'+
      '<article class="vw-article" hidden></article><div class="vw-tools"><small data-draft role="status">'+
      (draft?'已恢复当前标签页的草稿':'支持标题、列表、引用、加粗、行内代码和链接')+'</small>'+act('discard','丢弃草稿','v-link')+'</div></form>';
  }
  function canQuote(row){
    if(!projectProgress.canCopy(row))return null;
    return demandReferences(row).filter(r=>r.lines?.length).sort((a,b)=>b.at.localeCompare(a.at))[0];
  }
  function analyze(row){
    const stage=activeSegment(row),doc=route(row,'new');
    if(getDraft(row)){
      toast('已有未保存的新文档，已为你保留草稿。');
      window.location.hash=doc;return;
    }
    const ref=projectProgress.canCopy(row)?demandReferences(row).filter(r=>r.lines?.length&&Number(r.segment)===stage.number)
      .sort((a,b)=>b.at.localeCompare(a.at))[0]:null;
    const scope=['AD-'+row.id,'第 '+stage.number+' 段',demandPlacementLabel(row),'主指标 '+demandProfile(row).metricLabel,
      stage.start&&'SID 切换 '+stage.start].filter(Boolean).join(' · ');
    const groups=knownArms(stage).map(a=>'- '+[a.role==='control'?'对照':'实验',a.name,a.sid&&'SID '+a.sid,
      a.share!=null?'计划流量 '+a.share+'%':''].filter(Boolean).join(' · ')).join('\n');
    const body=templates['实验分析'].replace('## 对比范围',()=> '## 对比范围\n'+scope+'\n'+groups)
      .replace('## 实验数据',()=>ref?'## 实验数据\n已引用快照 · '+ref.date+'\n'+referenceText(ref)+'\n[核对报告]('+reportShareLink(referenceLink(row,ref))+')':'## 实验数据');
    const draft={title:(row.title+' · 第 '+stage.number+' 段实验分析').slice(0,100),kind:'实验分析',body,version:0};
    try{sessionStorage.setItem(draftKey(row),JSON.stringify(draft));}
    catch{toast('无法暂存分析草稿，请在项目文档中新建。');return;}
    window.location.hash=doc;
  }
  function render(row,id,locked){
    const list=docs(row),live=list.filter(d=>!d.archived),archive=list.filter(d=>d.archived);
    const current=selected(row,id),draft=getDraft(row,current?.id);
    const aside='<aside class="v-card vw-index"><div class="v-line"><h2>文档</h2>'+(!locked?newLink(row):'')+'</div>'+
      prd(row)+(!locked&&getDraft(row)?'<a class="vw-item" href="'+route(row,'new')+'">继续未保存的新文档</a>':'')+
      live.map(d=>item(row,d,d.id===current?.id)).join('')+
      (archive.length?'<details '+(current?.archived?'open':'')+'><summary>已归档 · '+archive.length+'</summary>'+archive.map(d=>item(row,d,d.id===current?.id)).join('')+'</details>':'')+
      '<small>'+(demoMode?'模拟文档保存在当前浏览器。':'文档与需求共享可见范围。')+'</small></aside>';
    const page=id==='new'&&!locked?editor(row,null,getDraft(row)):current?
      ((!locked&&draft&&!current.archived?'<div class="vw-resume">有未保存的草稿 '+act('edit','继续编辑','v-link')+'</div>':'')+reader(current,locked)):
      '<div class="v-empty"><strong>'+(id?'找不到这篇文档':'还没有项目文档')+'</strong><p>可以从方案、会议纪要或实验分析开始。</p>'+(!locked?newLink(row):'')+'</div>';
    return '<div class="vw-grid">'+aside+'<section class="v-card vw-paper" data-paper>'+page+'</section></div>';
  }
  let saving=false;
  async function persist(row,id,base,transform,note){
    if(saving||databaseBusy||pendingWorkspaceMutation)throw Error('正在保存其他修改，请稍后再试');
    const current=rows.find(r=>r.id===row.id);
    if(!current||current!==row||current.archived||workspaceState.access?.publicReadOnly||workspaceState.access?.restricted)
      throw Error('需求已经变化，请重新打开项目核对');
    const list=docs(row);
    if((list.find(d=>d.id===id)?.version||0)!==base)throw Error('文档已被更新。请先备份草稿，再核对最新版本。');
    const at=new Date().toISOString(),next=transform(list,at);
    ProjectDocs.validate(next);
    saving=true;
    try{
      // Demo demand edits live in memory. Persist the documents separately for reload.
      const demoKey=demoMode?ProjectSpace.userKey()+suffix(row):'';
      const snapshot=demoKey?localStorage.getItem(demoKey):null;
      if(demoKey)localStorage.setItem(demoKey,JSON.stringify(next));
      const updated={...row,projectDocs:next,updated:at,logs:[...row.logs,{at,text:note}]};
      if(!await save(rows.map(r=>r===row?updated:r))){
        if(demoKey&&localStorage.getItem(demoKey)===JSON.stringify(next)){
          if(snapshot===null)localStorage.removeItem(demoKey);else localStorage.setItem(demoKey,snapshot);
        }
        throw Error('未保存，请核对需求和网络后重试。');
      }
    }finally{saving=false;}
  }
  function mount(root,row,id){
    const host=root.querySelector('[data-paper]'),d=selected(row,id),locked=row.archived||workspaceState.access?.publicReadOnly;
    if(!host)return;
    const key=draftKey(row,d?.id);
    let base=d?.version||0;
    function fields(form){
      return {title:form.elements.title.value,kind:form.elements.kind.value,body:form.elements.body.value,version:base};
    }
    function remember(form){
      const hint=form.querySelector('[data-draft]');
      try{sessionStorage.setItem(key,JSON.stringify(fields(form)));hint.textContent='草稿已暂存至当前标签页 · Ctrl / ⌘ S 保存';}
      catch{hint.textContent='无法暂存草稿，请先保存文档再离开。';}
    }
    function leave(){
      if(id==='new')window.location.hash=route(row);
      else ProjectSpace.render();
    }
    function bind(form){
      const draft=getDraft(row,d?.id);base=draft?.version??d?.version??0;
      const input=form.elements.body;
      form.oninput=()=>remember(form);
      form.onkeydown=e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();form.requestSubmit();}};
      form.onsubmit=async e=>{
        e.preventDefault();if(saving)return;
        const values=fields(form),docId=d?.id||activityUuid(),where=window.location.hash;
        if(!values.title.trim()){form.elements.title.focus();toast('请填写文档标题');return;}
        const button=form.querySelector('[type=submit]');
        button.disabled=true;form.setAttribute('inert','');
        try{
          await persist(row,docId,base,(list,at)=>ProjectDocs.put(list,{...values,id:docId},at),(d?'更新':'新建')+'项目文档「'+values.title.trim()+'」');
          try{sessionStorage.removeItem(key);}catch{}
          if(where===window.location.hash){
            if(where===route(row,docId))ProjectSpace.render();
            else window.location.hash=route(row,docId);
          }
          toast('已保存项目文档');
        }catch(error){form.querySelector('[data-draft]').textContent=error.message;toast(error.message);}
        finally{button.disabled=false;form.removeAttribute('inert');}
      };
      function insert(text){
        if(!text)return;
        const prefix=input.selectionStart?'\n\n':'';
        if(input.value.length+text.length+prefix.length>30000){toast('文档过长，请先精简内容');return;}
        input.setRangeText(prefix+text,input.selectionStart,input.selectionStart,'end');input.focus();remember(form);
      }
      form.onclick=e=>{
        const btn=e.target.closest('[data-vw]'),a=btn?.dataset.vw;
        if(a==='preview'){
          const preview=form.querySelector('article');
          preview.hidden=!preview.hidden;input.hidden=!preview.hidden;form.querySelector('.vw-insert').hidden=!preview.hidden;
          btn.textContent=preview.hidden?'预览':'继续编辑';
          preview.innerHTML=ProjectDocs.markdown(input.value)||'<p>暂无正文</p>';
        }
        if(a==='template'){
          const kind=form.elements.kind.value;
          if(kind==='笔记'){toast('笔记使用空白模板，可切换其他文档类型');return;}
          if(!form.elements.title.value)form.elements.title.value=(row.title+' · '+kind).slice(0,100);
          insert(templates[kind]);
        }
        if(a==='summary')insert(projectProgress.copyText(row));
        if(a==='quote'){
          const ref=canQuote(row);
          if(ref)insert('## 实验引用 · 第 '+ref.segment+' 段 · '+ref.date+'\n'+referenceText(ref)+'\n[核对报告]('+reportShareLink(referenceLink(row,ref))+')');
        }
        if(a==='cancel')leave();
        if(a==='discard'&&confirm('丢弃本次未保存的草稿？已保存版本保持不变。')){
          try{sessionStorage.removeItem(key);}catch{}leave();
        }
      };
    }
    host.onclick=async e=>{
      const a=e.target.closest('[data-vw]')?.dataset.vw;
      if(!d||!a||saving||host.querySelector('form'))return;
      if(a==='download'){
        const url=URL.createObjectURL(new Blob(['# '+d.title+'\n\n'+d.body],{type:'text/markdown;charset=utf-8'}));
        const link=document.createElement('a');link.href=url;link.download=d.title.replace(/[\\/:*?"<>|]/g,'-')+'.md';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
      }
      if(a==='previous'&&d.previous)host.innerHTML='<div class="vw-tools">上一版 · v'+d.previous.version+'<div>'+act('back','当前版本')+(!locked&&!d.archived?act('restore','用此版编辑'):'')+'</div></div>'+article(d.previous);
      if(a==='back')ProjectSpace.render();
      if(locked)return;
      if(a==='archive'){
        try{
          await persist(row,d.id,d.version,list=>list.map(v=>v.id===d.id?{...v,archived:!v.archived}:v),(d.archived?'恢复':'归档')+'项目文档「'+d.title+'」');
          ProjectSpace.render();
        }catch(error){toast(error.message);}
      }
      if(!d.archived&&(a==='edit'||a==='restore')){
        const draft=getDraft(row,d.id);
        if(a==='restore'&&draft&&!confirm('使用上一版替换本标签页未保存的草稿？'))return;
        host.innerHTML=editor(row,d,a==='restore'?d.previous:draft);
        const form=host.querySelector('form');bind(form);
        if(a==='restore'){base=d.version;remember(form);}
        form.elements.body.focus();
      }
    };
    const form=host.querySelector('form');if(form)bind(form);
  }
  return {recent,render,mount,analyze};
})();

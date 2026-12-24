'use strict';
// Timeline and raw changes share the existing history route. Filters stay on this
// project; search text and draft excerpts are never copied to the URL.
globalThis.ProjectStory=(()=>{
  const story=FlowStory;
  const label={memory:'查看手记',experiments:'查看分段',follow:'查看跟进',overview:'项目概览',docs:'打开文档',history:'变更明细'};
  const join=xs=>xs.filter(Boolean).join(' · ');
  const option=(value,name)=>'<option value="'+esc(value)+'">'+esc(name)+'</option>';
  function path(row,filter={}){
    const segment=filter.around?'around'+filter.around:filter.segment?'s'+filter.segment:'';
    return ProjectSpace.path(row,'history',[segment,filter.kind,filter.origin].filter(Boolean).join('-'));
  }
  function parameters(mode){
    const parts=(mode||'').split('-');
    const [,around,segment]=/^(?:around([1-9]\d{0,5})|s([1-9]\d{0,5}|none))$/.exec(parts[0])||[];
    return {kind:parts.find(v=>Object.hasOwn(story.labels,v))||'',origin:parts.find(v=>Object.hasOwn(story.origins,v))||'',
      around:Number(around)||null,segment:segment||null};
  }
  function tabs(row,raw){
    const tab=(mode,title,on)=>'<a href="'+ProjectSpace.path(row,'history',mode)+'"'+(on?' aria-current="page"':'')+'>'+title+'</a>';
    return '<nav class="vs-tabs" aria-label="回顾方式">'+tab('','关键记录',!raw)+tab('changes','排期和操作记录',raw)+'</nav>';
  }
  function view(row,mode){
    const stages=hasLinkedExperiment(row)?allSegments(row):[];
    const canWrite=!row.archived&&!workspaceState.access?.publicReadOnly;
    if(mode==='changes')return '<div class="v-stack v-history">'+tabs(row,true)+DemandTimeline.render(DemandTimeline.events(row),row.state)+
      '<section class="v-card"><div class="v-line"><h2>进展记录</h2></div>'+
      (row.logs||[]).slice().sort((a,b)=>Date.parse(a.at)-Date.parse(b.at)).map(l=>'<p class="v-change"><time>'+
      esc(story.time(l.at).slice(0,10))+'</time>'+esc(l.text)+'</p>').join('')+demandActivityTimeline(row)+'</section></div>';
    return '<section class="v-card v-history vs-card"><div class="v-line">'+tabs(row,false)+
      '<div class="v-tools"><button class="v-link" type="button" data-vs="reload">刷新</button>'+
      (canWrite?'<button class="outline" type="button" data-vs="draft" disabled>整理回顾草稿</button>':'')+'</div></div>'+
      '<div class="vs-filters"><label class="v-search">'+icon('search')+
      '<input type="search" aria-label="搜索项目脉络" placeholder="查找内容、收录人或日期" maxlength="100"></label>'+
      '<select aria-label="选择实验分段" data-vs-segment'+(stages.length?'':' hidden')+'>'+option('','全部分段')+
      stages.map(s=>option('s'+s.number,'第 '+s.number+' 段'+(!s.closed?' · 当前':''))).join('')+
      (stages.length>1?option('around'+stages.at(-1).number,'上次换组前后'):'')+option('snone','未关联分段')+'</select>'+
      '<select aria-label="筛选脉络类型" data-vs-kind>'+option('','全部类型')+Object.entries(story.labels).map(pair=>option(...pair)).join('')+'</select>'+
      '<select aria-label="筛选收录来源" data-vs-origin hidden>'+option('','全部来源')+Object.entries(story.origins).map(pair=>option(...pair)).join('')+'</select>'+
      '<button type="button" class="v-link" data-vs="clear" hidden>清空</button></div>'+
      '<div class="vs-info"><small role="status">正在读取项目记录…</small><div class="vs-page"></div></div>'+
      '<div class="vs-list"></div><div class="vs-more"></div></section>';
  }
  function cite(row,e){
    const {type,id}=e.source;
    if(type==='inbox')return '<button type="button" class="v-link" data-vs="history">处理记录</button>';
    const sub=type==='memory'||type==='docs'?id:type==='history'?'changes':'';
    return label[type]?'<a class="v-link" href="'+esc(ProjectSpace.path(row,type,sub,['memory','docs'].includes(type)?e.source.version:undefined))+'">'+label[type]+icon('right')+'</a>':'';
  }
  function card(row,e){
    const flags=[e.segment&&!e.title.includes('第 '+e.segment+' 段')?'第 '+e.segment+' 段':'',e.detail];
    const context=join(flags);
    const tone=e.item?.kind==='blocker'&&e.item.state==='open'?'blocker':e.item?.kind==='hypothesis'&&e.item.state==='open'?'pending':e.type;
    const name=e.group==='log'?'需求变更':e.title;
    return '<li class="vs-entry" data-vs-type="'+tone+'">'+
      '<time>'+esc(e.local.slice(11,16)||'')+'</time><div><div class="vs-entry-top"><strong>'+esc(name)+'</strong>'+cite(row,e)+'</div>'+
      (e.text?'<p>'+esc(FlowEvidence.clip(e.text,230))+'</p>':'')+(context?'<small>'+esc(context)+'</small>':'')+'</div></li>';
  }
  let cleanup;
  const stop=()=>{cleanup?.();cleanup=null;};
  function mount(root,row,mode){
    stop();
    const host=root.querySelector('.vs-card');
    if(!host)return;
    const query=s=>host.querySelector(s);
    const segment=query('[data-vs-segment]'),kind=query('[data-vs-kind]'),origin=query('[data-vs-origin]'),search=query('input[type=search]');
    const info=query('.vs-info small'),pager=query('.vs-page'),list=query('.vs-list'),more=query('.vs-more');
    const draft=query('[data-vs=draft]'),clear=query('[data-vs=clear]'),initial=parameters(mode);
    const abort=new AbortController(),options={signal:abort.signal},key=ProjectSpace.userKey();
    const active=()=>!abort.signal.aborted&&host.isConnected&&rows.includes(row)&&key===ProjectSpace.userKey()&&!root.hidden;
    const limit=35;
    let seq=0,data,start=null,loading=false,timer,cache;
    segment.value=initial.around?'around'+initial.around:initial.segment?'s'+initial.segment:'';
    if(segment.selectedIndex<0){
      const v=initial.around?'around'+initial.around:'s'+initial.segment;
      segment.hidden=false;
      segment.add(new Option(story.scope(initial),v,false,true));
    }
    kind.value=initial.kind;origin.value=initial.origin;
    const params=()=>({...parameters([segment.value,kind.value,origin.value].filter(Boolean).join('-')),query:search.value.trim()});
    function paint(){
      if(!active()||!data)return;
      const filter=params(),filtered=story.select(data.events,filter);
      const dirty=!!(filter.segment||filter.around||filter.kind||filter.origin||filter.query);
      origin.hidden=!filter.origin&&!data.events.some(e=>e.item?.origin||e.item?.via);
      clear.hidden=!dirty;
      if(start===null)start=Math.max(0,filtered.length-limit);
      start=Math.max(0,Math.min(start,Math.max(0,filtered.length-1)));
      const visible=filtered.slice(start,start+limit),end=start+visible.length;
      cache=ProjectContext.recap(data,filter,30);
      if(draft){
        draft.disabled=loading||!cache.lines.length||!!cache.privateOnly;
        draft.title=cache.privateOnly?'回顾含个人记录，不写入共享文档':filtered.length>30?'整理当前范围内最近 30 条':'整理当前筛选内的记录，手动确认后保存';
      }
      info.textContent=join([filtered.length+' 条'+(dirty?' / 已加载 '+data.events.length+' 条':''),'由早到晚 · 北京时间',
        filter.origin==='chat'?'只列在对话中确认记下的内容':filter.origin?'只列人工收录的摘要':filter.segment||filter.around?'只列明确关联的分段':'按发生时间和当前可见版本',data.notice,
        cache.privateOnly?'含仅自己可见的手记，不能转为共享文档':filtered.length>30?'草稿节选最近 30 条':'']);
      pager.innerHTML=filtered.length>limit?'<button type="button" class="v-link" data-vs="prev"'+(!start?' disabled':'')+
        '>更早</button><span>'+(start+1)+'–'+end+'</span><button type="button" class="v-link" data-vs="next"'+
        (end>=filtered.length?' disabled':'')+'>更新</button>':'';
      let day=null,html='';
      for(const item of visible){
        if(item.day!==day){
          if(day!==null)html+='</ol></section>';
          day=item.day;
          html+='<section class="vs-day"><h3>'+esc(day||'时间未记录')+'</h3><ol>';
        }
        html+=card(row,item);
      }
      list.innerHTML=html?html+'</ol></section>':'<div class="v-empty">'+
        (dirty?'没有符合条件的记录。可以清空筛选，或核对「未关联分段」。':'暂无可查看的记录。')+'</div>';
      more.innerHTML=data.next?'<button type="button" data-vs="more" class="v-link">加载更早的手记</button>':'';
    }
    async function load(older=false){
      const n=++seq;loading=true;
      if(draft)draft.disabled=true;
      list.setAttribute('aria-busy','true');
      try{
        const result=await ProjectContext.story(row,older?data:null);
        if(!active()||seq!==n)return;
        data=result;loading=false;
        if(older)start=0;
        paint();
      }catch(err){
        if(!active()||seq!==n)return;
        data=cache=null;list.replaceChildren();pager.replaceChildren();more.replaceChildren();
        info.textContent=err instanceof TypeError?'网络异常，请重试。':err.message;
      }finally{
        if(active()&&seq===n){loading=false;list.removeAttribute('aria-busy');}
      }
    }
    function filter(){
      start=null;
      const url=path(row,params());
      if(location.hash!==url)history.replaceState(history.state,'',url);
      paint();
    }
    search.oninput=()=>{clearTimeout(timer);timer=setTimeout(filter,120);};
    kind.onchange=segment.onchange=origin.onchange=filter;
    host.onclick=event=>{
      const b=event.target.closest('button[data-vs]');
      if(!b||b.disabled||!active())return;
      const op=b.dataset.vs;
      if(op==='clear'){
        kind.value=search.value=origin.value=segment.value='';filter();search.focus();
      }else if(op==='history')ProjectInbox.show(row,true);
      else if(op==='reload'||op==='more'){if(!loading)void load(op==='more');}
      else if(op==='draft'&&cache&&!loading){
        clearTimeout(timer);paint();
        if(cache.privateOnly||!cache.lines.length)return;
        try{ProjectContext.draft(row,cache);}catch(error){toast(error.message);}
      }else if(op==='prev'||op==='next'){
        start+=op==='prev'?-limit:limit;
        paint();
      }
    };
    const changed=()=>{if(!document.hidden&&active())void load();};
    document.addEventListener('visibilitychange',changed,options);
    document.addEventListener('project-suggestions-closed',changed,options);
    document.addEventListener('project-memory-changed',e=>{if(e.detail?.key===key&&e.detail?.id===row.id)changed();},options);
    window.addEventListener('storage',e=>{if(e.key===key+'/memory/'+row.id)changed();},options);
    cleanup=()=>{abort.abort();clearTimeout(timer);};
    void load();
  }
  return {path,view,mount,stop};
})();

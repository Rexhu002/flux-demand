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
    return ProjectSpace.path(row,'history',[segment,filter.kind,filter.origin,filter.since&&'since'].filter(Boolean).join('-'));
  }
  function parameters(mode){
    const parts=(mode||'').split('-');
    const [,around,segment]=/^(?:around([1-9]\d{0,5})|s([1-9]\d{0,5}|none))$/.exec(parts[0])||[];
    return {kind:parts.find(v=>Object.hasOwn(story.labels,v))||'',origin:parts.find(v=>Object.hasOwn(story.origins,v))||'',
      around:Number(around)||null,segment:segment||null,since:parts.includes('since')};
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
      '<div class="vs-info"><small role="status">正在读取项目记录…</small><div class="vs-reading"></div><div class="vs-page"></div></div>'+
      '<div class="vs-list"></div><div class="vs-more"></div></section>';
  }
  function cite(row,e){
    const {type}=e.source;
    const t=e.transition;
    if(t?.memory)return '<a class="v-link" href="'+esc(FlowEvidence.href(row,t.memory))+'">依据手记 v'+t.memory.version+icon('right')+'</a>';
    if(t?.receipt)return '<button type="button" class="v-link" data-vs="history" data-receipt="'+esc(t.receipt)+'">处理记录</button>';
    if(type==='inbox')return '<button type="button" class="v-link" data-vs="history">处理记录</button>';
    const action=e.phase==='issue'?'查看原阻塞':e.phase==='resolution'?'查看解决记录':e.phase==='former'?'查看旧决定':label[type];
    return action?'<a class="v-link" href="'+esc(FlowEvidence.href(row,e.source))+'">'+action+icon('right')+'</a>':'';
  }
  function card(row,e){
    const flags=[e.segment&&!e.title.includes('第 '+e.segment+' 段')?'第 '+e.segment+' 段':'',e.detail];
    const context=join(flags);
    const tone=e.phase==='resolution'?'resolved':e.item?.kind==='blocker'&&e.item.state==='open'?'blocker':
      e.item?.kind==='hypothesis'&&e.item.state==='open'?'pending':e.type;
    const name=e.group==='log'&&!e.transition?.label?'需求变更':e.title;
    return '<li class="vs-entry" data-vs-type="'+tone+'">'+
      '<time>'+esc(e.local.slice(11,16)||'')+'</time><div><div class="vs-entry-top"><strong>'+
      (e.delta?'<span class="vs-delta">'+esc(e.delta)+'</span>':'')+esc(name)+'</strong>'+cite(row,e)+'</div>'+
      (e.text?'<p>'+esc(FlowEvidence.clip(e.text,230))+'</p>':'')+(context?'<small>'+esc(context)+'</small>':'')+'</div></li>';
  }
  let cleanup;
  const stop=()=>{cleanup?.();cleanup=null;};
  function mount(root,row,mode,searchTerm){
    stop();
    const host=root.querySelector('.vs-card');
    if(!host)return;
    const query=s=>host.querySelector(s);
    const segment=query('[data-vs-segment]'),kind=query('[data-vs-kind]'),origin=query('[data-vs-origin]'),search=query('input[type=search]');
    const info=query('.vs-info small'),pager=query('.vs-page'),list=query('.vs-list'),more=query('.vs-more');
    const draft=query('[data-vs=draft]'),clear=query('[data-vs=clear]'),initial=parameters(mode);
    const reading=query('.vs-reading');
    if(searchTerm)search.value=searchTerm;
    let needsReload=false;
    const abort=new AbortController(),options={signal:abort.signal},key=ProjectSpace.userKey();
    const active=()=>!abort.signal.aborted&&host.isConnected&&rows.includes(row)&&key===ProjectSpace.userKey()&&!root.hidden;
    const limit=35;
    let seq=0,data,start=null,loading=false,timer,cache,undo,since=initial.since,requested='';
    segment.value=initial.around?'around'+initial.around:initial.segment?'s'+initial.segment:'';
    if(segment.selectedIndex<0){
      const v=initial.around?'around'+initial.around:'s'+initial.segment;
      segment.hidden=false;
      segment.add(new Option(story.scope(initial),v,false,true));
    }
    kind.value=initial.kind;origin.value=initial.origin;
    const params=()=>({...parameters([segment.value,kind.value,origin.value].filter(Boolean).join('-')),query:search.value.trim(),since});
    const narrowed=filter=>!!(filter.segment||filter.around||filter.kind||filter.origin||filter.query);
    function readBar(filter,diff){
      const point=data.point;
      if(!ProjectReading.available()){reading.replaceChildren();return;}
      const label=point?'上次看到 '+story.time(point.at).slice(5,16):'只在本机保存已加载记录的版本，用于下次查看变化';
      const canMark=!narrowed(filter)&&!data.failed&&data.events.length;
      const mark=canMark&&(!point||diff.count||diff.missing);
      // Only the unfiltered projection can count changes against a bookmark.
      const badge=Object.keys(data.lookup).length?'':' <b>'+diff.count+'</b>';
      reading.innerHTML=(point?'<button class="vs-since" type="button" aria-pressed="'+since+'" data-vs="since" title="'+
        esc(label)+'">上次阅读后'+badge+'</button>':'')+
        (mark?'<button type="button" class="v-link" title="'+esc(label)+'" data-vs="mark">看到这里</button>':'')+
        (undo?'<button type="button" class="v-link" data-vs="undo">撤销标记</button>':
          point?'<button type="button" class="v-link" data-vs="forget" title="只移除此项目在当前浏览器的阅读位置">清除标记</button>':'');
    }
    function paint(){
      if(!active()||!data||loading)return;
      const filter=params(),diff=ProjectReading.compare(data,data.point);
      const filtered=story.select(since?diff.events:data.events,filter);
      const dirty=narrowed(filter)||since;
      readBar(filter,diff);
      origin.hidden=!filter.origin&&!data.next&&!Object.keys(data.lookup).length&&
        !data.events.some(e=>e.item?.origin||e.item?.via||e.item?.verificationVia||e.item?.verificationOrigin);
      clear.hidden=!dirty;
      if(start===null)start=Math.max(0,filtered.length-limit);
      start=Math.max(0,Math.min(start,Math.max(0,filtered.length-1)));
      const visible=filtered.slice(start,start+limit),end=start+visible.length;
      cache=ProjectContext.recap(data,filter,30,diff);
      if(draft){
        draft.disabled=loading||!cache.lines.length||!!cache.privateOnly;
        draft.title=cache.privateOnly?'回顾含个人记录，不写入共享文档':filtered.length>30?'整理当前范围内最近 30 条':'整理当前筛选内的记录，手动确认后保存';
      }
      info.title=since?ProjectReading.describe(data.point,diff):'按发生时间由早到晚排列，展示当前可见版本';
      info.textContent=join([filtered.length+' 条'+(dirty?' / 已加载 '+data.events.length+' 条':''),
        since&&ProjectReading.describe(data.point,diff,true),since?'北京时间':'由早到晚 · 北京时间',
        !since&&(filter.origin==='chat'?'只列在对话中确认记下的内容':filter.origin?'只列人工收录的摘要':filter.segment||filter.around?'只列明确关联的分段':''),data.notice,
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
        (since&&!data.point?'在全部记录里标记一次，下次回来可直接看变化。':
          since&&!diff.count?'已加载范围内暂无新增或更新的记录。':
          dirty?'没有符合条件的记录。可以清空筛选，或核对「未关联分段」。':'暂无可查看的记录。')+'</div>';
      more.innerHTML=data.next?'<button type="button" data-vs="more" class="v-link">加载更早的手记</button>':'';
    }
    async function load(older=false,lookup=older?data.lookup:story.lookup(params())){
      const n=++seq;loading=true;
      requested=JSON.stringify(lookup);
      if(!older){
        data=cache=null;
        list.replaceChildren();pager.replaceChildren();more.replaceChildren();reading.replaceChildren();
        info.textContent='正在读取项目记录…';
      }
      if(draft)draft.disabled=true;
      list.setAttribute('aria-busy','true');
      try{
        const result=await ProjectContext.story(row,older?data:null,lookup);
        if(!active()||seq!==n)return;
        data=result;loading=false;
        if(older)start=0;
        paint();
      }catch(err){
        if(!active()||seq!==n)return;
        data=cache=null;list.replaceChildren();pager.replaceChildren();more.replaceChildren();reading.replaceChildren();
        info.textContent=err instanceof TypeError?'网络异常，请重试。':err.message;
      }finally{
        if(active()&&seq===n){loading=false;list.removeAttribute('aria-busy');}
      }
    }
    function filter(){
      start=null;
      const url=path(row,params());
      if(location.hash!==url){
        history.replaceState(history.state,'',url);
        ProjectSpace.recent(row,'history',url.split('/')[3]);
      }
      if(needsReload)return;
      const lookup=story.lookup(params()),key=JSON.stringify(lookup);
      // A complete, broad read already includes all candidates. Otherwise a
      // source, topic or segment change must move the filter ahead of LIMIT.
      if(key!==requested&&(loading||!data||data.next||Object.keys(data.lookup).length)){
        start=null;void load(false,lookup);return;
      }
      paint();
    }
    search.oninput=()=>{clearTimeout(timer);timer=setTimeout(filter,120);};
    kind.onchange=segment.onchange=origin.onchange=filter;
    host.onclick=async event=>{
      const b=event.target.closest('button[data-vs]');
      if(!b||b.disabled||!active())return;
      const op=b.dataset.vs;
      if(op==='clear'){
        kind.value=search.value=origin.value=segment.value='';since=false;filter();search.focus();
      }else if(op==='since'){
        since=!since;filter();
        query('[data-vs=since]')?.focus({preventScroll:true});
      }else if(['mark','forget','undo'].includes(op)&&data&&!loading){
        try{
          const old=data.point;
          if(op==='mark'&&narrowed(params()))return;
          if(op==='undo'&&(!undo||JSON.stringify(old)!==JSON.stringify(undo.after)))throw Error('阅读位置已变化，请先刷新。');
          const value=op==='undo'?undo.before:op==='mark'?ProjectReading.create(row,data):null;
          ProjectReading.replace(row,old,value);
          const was=since;
          since=op==='undo'?undo.was:false;
          data.point=value;
          undo=op==='undo'?null:{before:old,after:value,was};
          filter();
          toast(op==='undo'?'已撤销阅读标记':value?'已在本机标记 '+value.items.length+' 条记录，下次可查看变化':'已清除本机阅读标记');
        }catch(error){toast(error.message);}
      }else if(op==='history')ProjectInbox.show(row,true,b.dataset.receipt);
      else if(op==='reload'&&needsReload){
        b.disabled=true;
        try{await ProjectSpace.reload(row,active,{search:search.value});}
        catch(error){if(active())toast(error.message);}
        finally{if(b.isConnected)b.disabled=false;}
      }else if(op==='reload'||op==='more'){if(!loading)void load(op==='more');}
      else if(op==='draft'&&cache&&!loading){
        clearTimeout(timer);paint();
        if(cache.privateOnly||!cache.lines.length)return;
        const displayed=cache,term=search.value,valid=()=>active()&&cache===displayed&&!loading&&search.value===term;
        draft.disabled=true;
        try{await ProjectContext.draft(row,displayed,valid);}
        catch(error){
          if(!valid())return;
          toast(error.message);
          if(error.staleWorkspace){
            needsReload=true;data=cache=null;list.replaceChildren();pager.replaceChildren();more.replaceChildren();reading.replaceChildren();
            info.textContent=error.message;query('[data-vs=reload]').textContent='刷新项目';
          }else if(error.staleEvidence)void load();
        }finally{if(valid())draft.disabled=false;}
      }else if(op==='prev'||op==='next'){
        start+=op==='prev'?-limit:limit;
        paint();
      }
    };
    const changed=()=>{if(!document.hidden&&active()&&!needsReload)void load();};
    document.addEventListener('project-suggestions-closed',changed,options);
    window.addEventListener('storage',event=>{
      if(active()&&data&&event.key===ProjectReading.key(row)){
        undo=null;data.point=ProjectReading.read(row);start=null;paint();
      }
    },options);
    ProjectSync.watch(host,row,changed);
    cleanup=()=>{abort.abort();clearTimeout(timer);};
    void load();
  }
  return {path,view,mount,stop};
})();

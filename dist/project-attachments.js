'use strict';
// The picker lives for one question in one project and model. It never
// preselects, persists or forwards a search term to the company model.
globalThis.ProjectAttachments=(()=>{
  const order=['blocker','decision','progress','hypothesis','action'];
  // Rank only material already loaded by opening this picker. Use excerpts,
  // not hidden text beyond the preview. A recommendation is never consent.
  function recommend(page,question,stage,docs=[]){
    const q=String(question||'').trim().slice(0,300);
    if(!q||!page||/历史|上段|上一段|上次|以前|过去|第\s*\d+\s*段/.test(q))return new Map();
    const notes=ProjectSense.currentNotes(page).filter(n=>n.state==='open'&&!n.personal&&
      (n.segment||0)===stage&&!n.replacedBy&&!FlowMemory.generated(n)&&n.origin?.kind!=='system'&&
      !FlowMemory.review(n,docs,stage).length&&['progress','blocker','decision'].includes(n.kind));
    const decision=/决定|决策|放量|拍板/.test(q),blocker=/卡[在哪点住]|阻塞|瓶颈|受阻|没放量/.test(q);
    const terms=FlowEvidence.fragments(q).filter(t=>t.length>=2&&!/^(?:项目|需求|一下|帮忙|整理|汇报|今天|分析|实验|相关|请问|为啥)$/.test(t));
    const conflict=decision?ProjectSense.conflicts(notes,stage)[0]:null;
    const scored=notes.map(n=>{
      const body=FlowMemory.excerpt(n).text.toLowerCase();
      const relevant=decision&&n.kind==='decision'||blocker&&n.kind==='blocker'||/进度|进展/.test(q)&&n.kind==='progress';
      const disputed=conflict?.includes(n);
      const score=(disputed?1000:0)+(relevant?8:0)+terms.filter(t=>body.includes(t)).reduce((s,t)=>s+Math.min(t.length,10),0);
      return {n,score,reason:disputed?'方向待核对':relevant?'问题相关':'关键词匹配'};
    }).filter(c=>c.score).sort((a,b)=>b.score-a.score||b.n.seq-a.n.seq);
    const seen=new Set(),result=new Map();
    for(const {n,reason} of scored){
      if(seen.has(n.kind)&&!conflict?.includes(n))continue;
      seen.add(n.kind);result.set(n.id,reason);
      if(result.size===3)break;
    }
    return result;
  }
  function candidates(page,priority){
    const valid=FlowMemory.latest([...(page.items||[]),...(page.heads||[]),...(page.decisionPair||[])])
      .filter(n=>n.state==='open'&&!n.personal&&!n.evidencePending);
    const first=priority?order.map(kind=>valid.find(n=>n.kind===kind)).filter(Boolean):[];
    return [...first,...valid.filter(n=>!first.includes(n))].map(FlowMemory.excerpt);
  }
  const info=n=>[FlowMemory.stateName(n),FlowMemory.sourceName(n)||'人工手记',
    n.segment&&'第 '+n.segment+' 段',activityTime(n.at),'v'+n.version].filter(Boolean).join(' · ');
  const quote=n=>info(n)+' · '+FlowMemory.excerpt(n).text;
  function bind(box,row,composer,onClear,paper,onPassage){
    const store=FlowMemoryStore.open(row),summary=box.querySelector('summary'),idle=summary.textContent;
    const area=box.querySelector('div'),picked=new Map(),pool=new Map();
    const stage=hasLinkedExperiment(row)?activeSegment(row).number:0;
    let recommendPage,reorder,ranked=new Map();
    let model='',only=false,loaded=false,serial=0,next=null,filter={},loading=false,updateCounts,passage;
    const label=()=>paper&&!passage&&ProjectPassage.eligible(paper)?'附手记 · 本文无可选原句':idle;
    const hasPicks=()=>picked.size>0||!!passage?.count();
    const current=()=>box.isConnected&&store.current();
    function clear(reason='手记已变化'){
      onClear?.();
      serial++;
      const touched=hasPicks();passage=null;onPassage?.(false);
      box.open=false;loading=loaded=only=false;next=null;
      recommendPage=null;ranked.clear();reorder=null;
      picked.clear();pool.clear();area.replaceChildren();model='';updateCounts=null;
      summary.textContent=touched?reason+'，已取消勾选。重新选择':idle;
    }
    function selection(){
      if(hasPicks()&&(!current()||!model||model!==WorkAssistantAI.model())){
        clear('模型或项目已变化');
        throw Error('模型或项目已变化，请重新选择本轮材料。');
      }
      return [...picked.values()];
    }
    function setup(){
      area.innerHTML='<section class="pa-tools"><select data-pa-kind aria-label="手记类型"><option value="">全部类型</option>'+
        order.map(k=>'<option value="'+k+'">'+({blocker:'未解决阻塞',decision:'决定',progress:'进展',hypothesis:'待验证',action:'待办线索'})[k]+'</option>').join('')+
        '</select>'+(stage>1?'<button type="button" class="outline" data-pa-stage aria-pressed="false">仅第 '+stage+' 段</button>':'')+
        '<span><input type="search" maxlength="100" autocomplete="off" placeholder="搜手记" aria-label="搜索手记关键词">'+
        '<button type="button" data-pa-go>查找</button></span></section>'+
        '<small data-pa-hint aria-live="polite"></small><section class="pa-results" aria-label="可附上的项目手记"></section>'+
        '<section class="pa-end"><button type="button" class="scene-link" data-pa-selected aria-pressed="false">只看已选</button>'+
        '<button type="button" data-pa-reset>重置筛选</button><button type="button" class="outline" data-pa-done>完成</button></section>';
      const get=s=>area.querySelector(s),kind=get('select'),stageButton=get('[data-pa-stage]');
      const list=get('.pa-results'),search=get('[type=search]'),chosen=get('[data-pa-selected]');
      const hint=get('[data-pa-hint]'),reset=get('[data-pa-reset]');
      const enabled=()=>stageButton?.getAttribute('aria-pressed')==='true';
      function counts(){
        const lines=passage?.count();
        summary.textContent=lines?'仅本轮附上 '+(picked.size?picked.size+' 条手记、':'')+lines+' 行本文':
          picked.size?'仅本轮附上 '+picked.size+' 条手记（最多 3 条）':label();
        onPassage?.(!!lines);
        passage?.update(picked.size);
        chosen.disabled=!picked.size&&!only;
        chosen.textContent=(only?'全部候选':'只看已选')+' · '+picked.size+'/3';
        chosen.setAttribute('aria-pressed',String(only));
        reset.hidden=!kind.value&&!enabled()&&!search.value&&!Object.keys(filter).length;
        hint.textContent=!WorkAssistantAI.ready()?'公司模型未就绪，请先选择可用模型。':
          only?'下方为本轮勾选的手记摘录':picked.size===3?'已选满 3 条，取消一条后可更换':
          Object.keys(filter).length?'只保留有效手记，切换筛选保留勾选':ranked.size?
            '本地按问题优先列出相关手记，手动勾选后才会附上':'每类最新一条排在前面，其余按记录时间排列';
        for(const c of list.querySelectorAll('input')){
          c.checked=picked.has(c.value);
          c.disabled=!c.checked&&(picked.size>=3||!WorkAssistantAI.ready());
        }
      }
      updateCounts=counts;
      function paint(message=''){
        const ids=only?[]:[...ranked.keys()];
        const notes=only?[...picked.values()]:[...ids.map(id=>pool.get(id)).filter(Boolean),...[...pool.values()].filter(n=>!ranked.has(n.id))];
        list.innerHTML=notes.map(n=>'<label><input type="checkbox" value="'+esc(n.id)+'">'+
          '<span><small>'+(!only&&ranked.has(n.id)?'<b data-pa-match>'+esc(ranked.get(n.id))+'</b> · ':'')+
            esc(info(n))+'</small>'+esc(n.text)+'</span></label>').join('')+
          (message?'<p role="status">'+esc(message)+'</p>':!notes.length?'<p>暂无匹配的有效手记。</p>':'')+
          (!only&&!loading&&(next||message)?'<button type="button" class="scene-link" data-pa-more>'+
            (message?'重新读取':'查看更多')+'</button>':'');
        counts();
      }
      reorder=()=>{
        if(!recommendPage||only||loading||!current())return;
        ranked=recommend(recommendPage,composer.value,stage,ProjectWriter.docs(row));
        paint();
      };
      async function read(more=false){
        const ticket=++serial;
        const cursor=more?next:null;
        if(!more){
          only=false;next=null;recommendPage=null;ranked.clear();pool.clear();list.scrollTop=0;
          const k=kind.value,q=search.value.trim();
          filter={...(k?{kind:k}:{}),...(['blocker','hypothesis'].includes(k)?{state:'open'}:{}),
            ...(enabled()?{segment:stage}:{}),...(q?{q}:{})};
        }
        loading=true;paint('正在读取…');
        try{
          const data=await store.load({...filter,limit:12,...(cursor?{before:cursor}:{})});
          if(ticket!==serial||!current())return;
          if(!store.expected||data.version!==store.expected||data.personal||data.archived)throw Error();
          for(const n of candidates(data,!cursor&&!Object.keys(filter).length)){
            if(picked.has(n.id)&&picked.get(n.id).version!==n.version)return clear();
            pool.set(n.id,n);
          }
          next=data.next;loading=false;
          if(!cursor&&!Object.keys(filter).length){recommendPage=data;reorder();}
          else paint();
        }catch{
          if(ticket===serial&&current()){loading=false;paint('暂时无法核对手记。');}
        }
      }
      const apply=()=>void read();
      kind.onchange=apply;get('[data-pa-go]').onclick=apply;
      if(stageButton)stageButton.onclick=()=>{stageButton.setAttribute('aria-pressed',String(!enabled()));apply();};
      search.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();apply();}};
      search.oninput=()=>{reset.hidden=false;};
      search.onsearch=()=>{if(!search.value&&filter.q)apply();};
      reset.onclick=()=>{kind.value=search.value='';stageButton?.setAttribute('aria-pressed','false');apply();};
      chosen.onclick=()=>{only=!only;list.scrollTop=0;paint();};
      get('[data-pa-done]').onclick=()=>{box.open=false;composer.focus();};
      list.onclick=e=>{if(e.target.closest('[data-pa-more]')&&!loading)void read(!!next);};
      list.onchange=e=>{
        const c=e.target,n=pool.get(c.value);
        if(!c.matches('input')||!current())return;
        if(!c.checked)picked.delete(c.value);
        else if(n&&picked.size<3&&WorkAssistantAI.ready()){
          const selected=WorkAssistantAI.model();
          if(hasPicks()&&model!==selected)return clear('模型已变化');
          model=selected;picked.set(n.id,n);
        }
        if(only){if(!picked.size)only=false;paint();}
        else counts();
      };
      if(ProjectPassage.eligible(paper)){
        passage=ProjectPassage.mount(area,paper,()=>{
          if(!current()||!WorkAssistantAI.ready()||hasPicks()&&model!==WorkAssistantAI.model()){
            clear('模型或项目已变化');return false;
          }
          model=WorkAssistantAI.model();return true;
        },counts,()=>{box.open=false;composer.focus();});
      }
      apply();
    }
    box.ontoggle=()=>{
      if(!box.open||!current())return;
      if(loaded)return reorder?.();
      loaded=true;summary.textContent=idle;setup();
    };
    // Loading/refreshing the model menu can replace the selected model even
    // without a select change event. Do not carry consent across that change.
    const controls=box.closest('.pc-shell').querySelector('[data-assistant-model-controls]');
    const observer=controls&&new MutationObserver(()=>{
      if(hasPicks()&&model!==WorkAssistantAI.model())clear('模型已变化');
      else updateCounts?.();
    });
    if(observer)observer.observe(controls,{childList:true});
    return {clear,selection,document:()=>passage?.selection()||null,dispose(){observer?.disconnect();clear();}};
  }
  return {bind,candidates,recommend,quote};
})();

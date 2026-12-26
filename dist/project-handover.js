'use strict';
// Never put prior statements in input values, document drafts or form
// signatures. The only optional insertion consists of generic questions.
globalThis.ProjectHandover=(()=>{
  const labels={review:'依据待核',counterexample:'未获支持',blocker:'阻塞',decision:'历史决定',
    question:'待验证',followup:'跟进中',action:'待办线索',supported:'曾获支持',resolved:'已解决'};
  async function local(row,page,includeOrigin,path,locate){
    const phases=path(),items=[];
    if(includeOrigin)phases.set(String(row.id),0);
    for(const [id,depth] of phases){
      const p=locate(id);
      if(!p||depth>32)continue;
      const store=FlowMemoryStore.open(p),tasks=feedbackRecords().filter(f=>String(f.demandId)===id&&f.sourceMemory);
      const {items:notes}=await store.load({limit:10000});
      for(const n of notes){
        if(n.personal||n.kind==='progress'||n.state==='withdrawn'||n.kind==='decision'&&n.origin?.kind==='agent')continue;
        const task=n.kind==='action'&&tasks.find(f=>f.sourceMemory.id===n.id);
        if(task&&(!['待跟进','跟进中'].includes(task.status)||task.sourceMemory.version!==n.version))continue;
        const category=n.state==='refuted'?'counterexample':n.state!=='open'?n.state:task?'followup':
          n.kind==='hypothesis'?'question':n.kind;
        const sealed=n.segment&&n.segment!==1+(p.segmentHistory?.length||0);
        const stage=sealed?p.segmentHistory?.[n.segment-1]:p;
        const scope=!stage||stage.deleted?{basis:'unavailable',placements:[]}:{basis:sealed?'sealed':n.segment?'current':'project',
          placements:stage.trackingPlacements??stage.placements??[],analysisMetric:stage.analysisMetric};
        items.push({...n,thread:n.id,revision:n.version,id,title:p.title,depth,category,scope,origin:n.origin?.kind});
      }
    }
    const seen={};
    items.sort((a,b)=>a.depth-b.depth||Date.parse(b.at)-Date.parse(a.at));
    for(const n of items)n.rank=seen[n.category]=(seen[n.category]||0)+1;
    const rank=Object.keys(labels);
    items.sort((a,b)=>a.rank-b.rank||rank.indexOf(a.category)-rank.indexOf(b.category));
    return {enabled:true,items:items.slice((page-1)*16,page*16),projects:phases.size,total:items.length,page,
      truncated:[...phases.values()].some(d=>d>32),next:page*16<items.length?page+1:null};
  }
  const title=(s,max)=>s.length>max?s.slice(0,max)+'…':s;
  function context(n){
    const {basis,placements,analysisMetric}=n.scope;
    const label=analysisMetric?demandProfile({analysisMetric}).metricLabel:'';
    const ref=basis==='receipt'?n.scope:n.scope.atVerification;
    const scopeLabel={unavailable:'分段不可核对',sealed:'已封存',receipt:'原分析范围'};
    const where=[n.segment?'第 '+n.segment+' 段':'',scopeLabel[basis]||'项目当前配置',
      placements?.length?placements.join('、'):'',label,ref&&((ref.exploratory?'探索性':'')+(ref.method==='did'?'DID':'普通实验')),
      ref?.from&&ref?.through?ref.from+' 至 '+ref.through:'',ref?.excluded?'排除 '+ref.excluded+' 天':'',
      ref?.coverage&&ref.coverage!=='complete'?'覆盖不完整':''].filter(Boolean).join(' · ');
    return '上溯 '+n.distance+' 期 · '+title(n.title,24)+' · '+where+' · 手记 v'+n.revision;
  }
  function point(n,writing){
    const review=n.category==='review',warning=review||n.upstream&&n.upstream.status!=='reviewed'||n.category==='counterexample'||n.category==='blocker';
    const text=review?(n.evidence==='unavailable'?'原分析暂不可核验，请查阅原项目。':'依据已订正，等待原决定复核。'):
      (n.origin==='agent'?'AI 草稿 · ':'')+n.text+(n.result?' → '+n.result:'')+(n.reason?' · '+n.reason:'')+
        (n.clipped?'…':'')+(n.evidence==='reviewed'?' · 订正后已人工维持':'');
    const source=esc(context(n));
    const label=writing?'<a target="_blank" rel="noopener noreferrer" title="在新标签页核对原手记" href="'+
      esc(ProjectSpace.path({id:n.id},'memory',n.thread,n.revision))+'">'+source+' ↗</a>':source;
    return '<div class="vh-point'+(warning?' vh-changed':'')+'"><b>'+esc(labels[n.category]||'原记录')+'</b><div>'+
      (text.length>84?'<details><summary>'+esc(title(text,56))+' 展开</summary>'+esc(text)+'</details>':'<span>'+esc(text)+'</span>')+
      '<small>'+label+'</small>'+ProjectImpact.upstream(n.upstream,writing,true)+'</div></div>';
  }
  function checklist(items){
    const has=(...kinds)=>items.some(n=>kinds.includes(n.category));
    return ['## 上期经验复验','- 本期的版位、人群和主指标与上期有哪些差异？',
      (has('review')||items.some(n=>n.upstream))&&'- 有哪些依据已变化？确认新口径前，哪些判断需要暂缓？',
      has('counterexample')&&'- 之前未获支持的假设，本期准备如何复验？',
      has('decision','supported')&&'- 原决定的适用前提是否仍然成立？什么证据会推翻它？',
      has('question','action','blocker','followup')&&'- 还有哪些问题需要核实？由谁在何时跟进？'
    ].filter(Boolean).join('\n');
  }
  function mount(target,row,editor,{audience,path,locate,insert,pager}){
    const {inheritProject:choose,privateDemand:privacy,kind}=editor.elements,writing=!!insert;
    const visible=()=>writing?kind.value==='方案':choose.checked&&!privacy?.checked&&dialog.open;
    const scope=audience(target,row,visible);
    let turn=0,page=1,last='',items=[];
    function clear(){
      turn++;last='';items=[];
      target.hidden=true;target.replaceChildren();
    }
    async function update(){
      if(!visible()||!scope.active()){clear();return;}
      const request=++turn,active=()=>request===turn&&visible()&&scope.active();
      if(!writing&&!last){target.hidden=false;target.textContent='正在核对上期依据…';}
      try{
        const data=await scope.check(demoMode?local(row,page,!writing,path,locate):
          ProjectHistory.open(row).request('handover',{page,...(!writing?{origin:1}:{})}));
        if(!active())return;
        if(!data.enabled){clear();return;}
        if(!data.items.length&&page>1){page=1;return update();}
        if(!data.total&&!data.truncated){clear();return;}
        items=data.items.map(n=>({...n,distance:n.depth+(writing?0:1)}));
        const blocks=items.map(n=>point(n,writing)),first=blocks.slice(0,3).join('');
        const more=blocks.length>3?'<details><summary>再看本页 '+(blocks.length-3)+' 条</summary>'+blocks.slice(3).join('')+'</details>':'';
        const tally=data.projects+' 个项目 · '+data.total+' 条';
        const boundary=data.truncated?'<small>已上溯 32 期，较早的记录需在原项目查看。</small>':'';
        const body=first+more+pager(page,data.next)+boundary;
        const alerts=[...new Set(items.filter(n=>['review','counterexample','blocker'].includes(n.category)).map(n=>labels[n.category]))];
        if(items.some(n=>n.upstream&&n.upstream.status!=='reviewed'))alerts.unshift('上游变更');
        const markup=writing?'<details data-plan-lessons><summary>上期经验 · '+tally+
          (alerts.length?' <strong>'+alerts.join(' / ')+'</strong>':'')+'</summary><div class="vh-lessons">'+body+
          '<div class="vh-line"><small>只参考原项目。复验清单仅插入本页对应的问题，不复制原文。</small>'+
          (items.length?'<button type="button" class="v-link" data-checklist>插入复验清单</button>':'')+'</div></div></details>':
          '<div class="vh-line"><small>上期经验 · '+tally+'</small></div>'+body;
        if(markup===last)return;
        const expanded=target.querySelector('[data-plan-lessons]')?.open;
        last=markup;target.hidden=false;target.innerHTML=markup;
        if(expanded)target.querySelector('[data-plan-lessons]').open=true;
      }catch{
        if(!active())return;
        clear();target.hidden=false;
        target.innerHTML='暂时无法核对上期经验。<button class="v-link" type="button" data-handover-retry>重新读取</button>';
      }
    }
    target.onclick=e=>{
      if(!visible()||!scope.active())return;
      const button=e.target.closest('button');
      if(!button)return;
      if(button.hasAttribute('data-checklist')&&writing&&items.length){
        if(editor.elements.body.value.split('\n').includes('## 上期经验复验')){toast('正文中已有复验清单');return;}
        insert(checklist(items));
      }else if(button.dataset.historyPage||button.hasAttribute('data-handover-retry')){
        page=Number(button.dataset.historyPage)||1;void update();
      }
    };
    function change(){
      if(!writing)choose.disabled=!!privacy?.checked;
      page=1;clear();
      if(visible())void update();
    }
    if(writing)kind.addEventListener('change',change);
    else{
      choose.addEventListener('change',change);
      privacy?.addEventListener('change',change);
    }
    scope.watch(update,clear);
  }
  return {mount};
})();

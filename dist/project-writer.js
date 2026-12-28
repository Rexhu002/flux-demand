'use strict';
globalThis.ProjectWriter=(()=>{
  const templates={
    '方案':'## 背景与目标\n\n## 策略设计\n\n## 验证方式\n\n## 上线与回滚',
    '会议纪要':'## 讨论要点\n\n## 已确认事项\n\n## 待跟进',
    '实验分析':'## 对比范围\n\n## 实验数据\n\n## 观察与局限\n\n## 下一步',
    '笔记':''
  };
  const savedDay=ts=>new Date(Date.parse(ts)+8*3600000).toISOString().slice(0,10);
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
      {id:'sample-review',kind:'会议纪要',title:'排序策略分组复核',version:1,updated:row.logs?.[0]?.at||row.created,
        body:'## 待核对\n- 确认切换日前后的 SID 和分流计划\n- 检查各版位数据产出是否齐全\n- 在实验报告中保留本次比较的引用\n\n> 模拟会议记录。'}];
  }
  // Keep unfinished documents independently. The first draft retains the old /new URL.
  const isNew=id=>id==='new'||/^pending-[\da-f-]{36}$/i.test(id||'');
  function unfinished(row){
    const prefix=draftKey(row,'new').slice(0,-3),pending=[];
    try{
      for(let i=0;i<sessionStorage.length;i++){
        const key=sessionStorage.key(i);
        if(!key.startsWith(prefix))continue;
        const id=key.slice(prefix.length),draft=isNew(id)&&getDraft(row,id);
        if(draft)pending.push({id,title:draft.title||'未命名'+draft.kind});
      }
    }catch{}
    return pending;
  }
  function blankId(row){return getDraft(row)?'pending-'+activityUuid():'new';}
  const newLink=r=>'<a class="outline" data-vw-new href="'+route(r,blankId(r))+'">'+icon('plus')+' 新建文档</a>';
  function prd(row){
    const url=safeHttpUrl(row.prdUrl);
    return url?'<a class="vw-item" href="'+esc(url)+'" target="_blank" rel="noopener noreferrer">'+icon('docs')+'<span>打开外部 PRD<small>外部链接 · 未读取全文</small></span></a><div class="vh-materials" data-material-receipts hidden></div>':'';
  }
  function item(row,d,current){
    return '<a class="vw-item" href="'+route(row,d.id)+'" '+(current?'aria-current="page"':'')+'>'+icon('docs')+'<span>'+esc(d.title)+
      '<small>'+d.kind+' · v'+d.version+' · '+esc(savedDay(d.updated))+(d.archived?' · 已归档':'')+(getDraft(row,d.id)?' · 有草稿':'')+'</small>'+
      (!d.archived?'<small class="vw-ref-flag" data-vw-doc="'+esc(d.id)+'" hidden></small>':'')+'</span></a>';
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
  function openDraft(row,draft){
    if(!rows.includes(row)||row.archived||workspaceState.access?.restricted||workspaceState.access?.publicReadOnly)
      throw Error('当前项目无法创建文档。');
    if(draft.body.length>ProjectDocs.maxBody)throw Error('内容超出文档长度，请缩小范围。');
    const slot=blankId(row);
    try{sessionStorage.setItem(draftKey(row,slot),JSON.stringify({...draft,title:draft.title.slice(0,100),version:0}));}
    catch{throw Error('浏览器无法暂存草稿，请检查存储空间。');}
    window.location.hash=route(row,slot);
  }
  function reviewDraft(row,{kind,basis,assistant,body},proof){
    const existing=unfinished(row).find(({id})=>getDraft(row,id)?.reviewProof?.stamp===proof.stamp);
    if(existing){window.location.hash=route(row,existing.id);return;}
    const saved=docs(row).find(d=>!d.archived&&d.kind===kind&&d.basis&&d.basis.key===basis?.key&&
      d.basis.mark===basis.mark&&body.split('\n').filter(t=>t.startsWith('[复核约定')).some(t=>d.body.includes(t)));
    if(saved){window.location.hash=route(row,saved.id);toast('已打开同一份复核分析');return;}
    openDraft(row,{kind,basis,assistant,body,title:'第 '+activeSegment(row).number+' 段复核 · '+row.title,reviewProof:{
      ...proof,started:Date.now(),size:body.length,original:ProjectDocs.mark(body)}});
  }
  // Never merge a stale numerical block or infer what someone wrote.
  // Only an untouched prefix followed by a personal addendum qualifies.
  function previousComment(row,draft){
    const now=draft?.reviewProof;
    if(!now?.original||draft.body.length!==now.size||ProjectDocs.mark(draft.body)!==now.original)return '';
    let at=0,comment='';
    for(const {id} of unfinished(row)){
      const old=getDraft(row,id),prev=old?.reviewProof;
      if(!prev||old?.kind!=='实验分析'||prev.id!==now.id||prev.stamp===now.stamp||!(prev.started>at&&prev.started<now.started)||
        !Number.isSafeInteger(prev.size)||prev.size<1||prev.size>=old.body.length||
        ProjectDocs.mark(old.body.slice(0,prev.size))!==prev.original)continue;
      const text=old.body.slice(prev.size).trim();
      if(text){at=prev.started;comment=text;}
    }
    return comment;
  }
  function recovery(row,draft){
    const comment=previousComment(row,draft);
    return comment?'<details data-vw-recovery><summary>上次草稿有补充内容，展开核对</summary><p>'+esc(comment)+'</p>'+
      '<small>原草稿保留在本标签页。仅带入上次追加的文字，请按新数据核对。</small> '+
      act('recover','带入并标为待核对','v-link')+'</details>':'';
  }
  function inputDraft(row,body,mode){
    if(!body.trim())throw Error('请先写下讨论内容。');
    const kind=mode==='minutes'?'会议纪要':'笔记';
    const title=reportToday().slice(5)+' '+kind+' · '+row.title;
    openDraft(row,{title,body,kind});
  }
  function assistantDraft(row,title,text,assistant='local'){
    const origin=assistant==='company'?'公司 AI 生成':'助理整理';
    const body='> '+origin+' · '+reportToday()+' · AD-'+row.id+' · 请核对依据后再使用\n\n'+text;
    openDraft(row,{title,body,kind:'笔记',assistant});
  }
  function article(d,row){
    const edition=row&&!d.archived?' data-vw-project="'+row.id+'" data-vw-reading="'+esc(d.id)+'" data-vw-mark="'+ProjectPaper.mark(d)+'"':'';
    const b=d.basis;
    const origin=b?'<small class="vm-provenance">'+esc(['第 '+b.segment+' 段',b.scope==='overview'?'全部版位概览':'报告选定范围',
      b.source==='external'?'外部取数':'工作区数据',b.method==='did'?'DID':'普通实验',b.last&&'最近配对日 '+b.last].filter(Boolean).join(' · '))+'</small>':'';
    return '<article class="vw-article"'+edition+'>'+origin+(d.assistant&&!d.body.startsWith(d.assistant==='company'?'> 公司 AI 生成 ·':'> 助理整理 ·')?'<small class="vm-provenance">'+(d.assistant==='company'?'含公司 AI 生成内容':'含助理整理内容')+' · 请核对原始依据</small>':'')+'<h1>'+esc(d.title)+'</h1>'+ProjectDocs.markdown(d.body,!!edition)+'</article>';
  }
  function reader(row,d,locked){
    return '<div class="vw-tools"><span>'+d.kind+' · v'+d.version+' · '+esc(savedDay(d.updated))+'</span><div>'+
      (!demoMode&&!d.archived?'<button type="button" class="v-link" data-vw="quote-review">核对实验引用</button>':'')+
      (globalThis.ProjectHistory?.shared(row)?'<button type="button" class="v-link" data-open-editions aria-expanded="false">版本留存</button>':'')+
      (d.previous?act('previous','上一版','v-link'):'')+act('download','下载 MD','v-link')+
      (!locked&&!d.archived&&row.visibility!=='private'&&row.state!=='已结束'?
        act('follow',icon('flag')+' 记录跟进','outline'):'')+
      (!locked?act('archive',d.archived?'恢复文档':'归档','v-link')+(!d.archived?act('edit','编辑','primary'):''):'')+
      '</div></div><section data-quote-review hidden class="vw-quote-review" aria-live="polite"></section><section data-editions hidden class="vh-editions" aria-live="polite"></section>'+
      (globalThis.ProjectLineage?.citationSlot(row,d)||'')+ProjectExtract.panel(row,d,locked)+article(d,row);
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
      '<aside data-handover class="vh-plan" aria-label="上期经验" hidden></aside>'+recovery(row,draft)+
      '<small data-vw-minutes role="status" hidden></small>'+
      '<small data-vw-length role="alert" hidden></small>'+
      '<textarea name="body" aria-label="文档正文" placeholder="用 Markdown 记录方案、会议内容或实验结论…">\n'+esc(value.body)+'</textarea>'+
      '<article class="vw-article" hidden></article><div class="vw-tools"><small data-draft role="status">'+
      (draft?'已恢复当前标签页的草稿':'支持标题、列表、引用、加粗、行内代码和链接')+'</small>'+act('discard','丢弃草稿','v-link')+'</div></form>';
  }
  function canQuote(row){
    if(!projectProgress.canCopy(row))return null;
    return demandReferences(row).filter(r=>r.lines?.length).sort((a,b)=>b.at.localeCompare(a.at))[0];
  }
  // This tab only. Keep comparison IDs out of share links and never borrow a
  // selection from a different operator, segment or changed experiment.
  const visits=new Map();
  const visitKey=(row,n)=>JSON.stringify([ProjectSpace.userKey(),row.id,n]);
  const stamp=stage=>JSON.stringify([stage.start,stage.closed,stage.sidStart,stage.expStart,stage.expEnd,
    stage.expStartMode,stage.launchDate,stage.didWindows,stage.experimentArms,trackPlacements(stage),stage.analysisMetric]);
  function recall(row,n){
    if(!projectProgress.canCopy(row)||row.archived)return null;
    const key=visitKey(row,n),entry=visits.get(key),stage=allSegments(row).find(s=>s.number===n);
    if(!entry||!stage||entry.stamp!==stamp(stage)){visits.delete(key);return null;}
    return entry;
  }
  function latestReport(row){
    // A visit to a sealed segment takes precedence over an older selection
    // on the active segment. Never silently answer for the wrong visit.
    for(const [key,entry] of [...visits].reverse()){
      if(key===visitKey(row,entry.number))return entry.number;
    }
  }
  function capture(row,stage,detail,sample){
    if(!projectProgress.canCopy(row)||row.archived)return;
    const stack=detail.querySelector('.placement-report-stack:not([hidden])');
    const host=stack||detail.querySelector('[data-workspace-report]');
    const source=stack?'external':'workspace',method=experimentAnalysisMethod;
    const pair=validatedReportPair(host?.dataset.focusPair)||'';
    const observation=host?.querySelector('[data-did-result]:not([hidden])')?.dataset.observation||'';
    const scope=reportPlacementScope(companyId,row.id,stage);
    const entry={number:stage.number,stamp:stamp(stage),source,method,places:[...scope.selected],pair,observation};
    const selector=host?.querySelector('.report-group-choice select,[data-report-focus]');
    const comparison=selector?.value&&selector.selectedOptions?.[0]?.textContent?.trim();
    const key=visitKey(row,stage.number);
    visits.delete(key);visits.set(key,entry);
    if(visits.size>20)visits.delete(visits.keys().next().value);
    try{
      const result=sample||referenceSummary(row,stage,detail);
      if(!result?.lines?.length||result.source!==source)return;
      // Keep the native report reference separate from the writer's extra
      // display lines. A later chat must be able to recheck the exact quote.
      entry.reference=result;
      const versions=[result.overviewVersion,...(result.checks||[]).map(c=>c.version)].filter(Boolean);
      const lines=[...result.lines];
      if(method==='did'&&stack&&entry.places.length<=1){
        const el=stack.querySelector('external-experiment');
        const d=el?.didCoverage;
        if(d)lines.push('干预前覆盖 '+d.pre.count+'/'+d.pre.expected+' 天 · 干预后覆盖 '+d.post.count+'/'+d.post.expected+' 天');
      }
      entry.snapshot={...result,lines,comparison,date:reportToday(),time:new Date().toISOString(),versions:[...new Set(versions)]};
      return entry.snapshot;
    }catch(error){
      if(sample)throw error;
      // Selection can still be restored while the report is loading.
    }
  }
  function snapshotText(row,ref){
    const live=!ref.id;
    const versions=[...new Set([...(ref.versions||[]),ref.overviewVersion,...(ref.checks||[]).map(c=>c.version)].filter(Boolean))];
    const meta=[live?'分析快照':'已引用快照',ref.time?activityTime(ref.time):ref.date,
      '第 '+ref.segment+' 段',ref.source==='external'?'外部取数':'工作区数据',ref.method==='did'?'DID':'普通实验',
      ref.places?.join('、')].filter(Boolean).join(' · ');
    const lines=[meta,ref.period&&referencePeriodText(ref.period),...ref.lines,...(ref.coverage||[]),
      versions.length?'配置版本 '+versions.join('、'):''];
    if(!live)lines.push('[核对报告]('+reportShareLink(referenceLink(row,ref))+')');
    return lines.filter(Boolean).join('\n');
  }
  function cardSnapshot(row,stage){
    if(!projectProgress.canCopy(row))return;
    const card=document.querySelector('#project-space [data-v-result-for="'+row.id+'"] .pool-experiment-result');
    const shown=card?.querySelector('[data-compact-ready]')||card?.querySelector('.compact-fallback');
    const badge=shown?.querySelector('.v-comparisons');
    if(!badge||card.querySelector('.summary-read-warning'))return;
    const remote=card.querySelector('experiment-availability');
    if(remote&&(!remote.projectSettled||remote.projectUnavailable))return;
    const {summarySource:source,summaryMethod:method}=badge.dataset;
    const run=source==='workspace'?workspaceSegmentOverview(row):
      demoMode?demoExperimentSummary(row,method):badge.closest('experiment-availability')?.lastSummary;
    return overviewRef(row,stage,run,method,source);
  }
  function overviewRef(row,stage,run,method,source,forUpdate=false){
    if(!run?.overview||Number(run.segment)!==stage.number)return;
    const scope=overviewStage(row,stage);
    const b=reportDates.limits(scope,method);
    if(!b)return;
    const ref={segment:stage.number,analysisMetric:experimentMetricSpec(run).key,windowSpec:run.did,
      source,method,places:trackPlacements(stage),period:{start:b.start,through:b.through,range:'overview'},
      date:reportToday(),time:new Date().toISOString(),versions:run.configVersion?[run.configVersion]:[]};
    const groups=method==='did'?externalDidCandidates(run):externalOrdinaryCandidates(run);
    if(!groups.length)return;
    ref.lines=method==='did'?didOverviewLines(run,ref):overviewQuoteLines(run,ref.analysisMetric,'',true);
    if(!ref.lines.length)return;
    const days=projectCoverage(run,scope,method,groups);
    const check=ProjectFocus.reviewSnapshot({row,stage:scope,run,method,source,metric:ref.analysisMetric});
    const overviewKey=ProjectDocs.overviewKey(stage,run,method,source,ref.analysisMetric,b);
    const readings=groups.map(g=>({group:g.group,...projectMetricChange(g,ref.analysisMetric)}));
    const snapshot={...check,...ref,overviewKey,readings,metricLabel:experimentMetricSpec(run).label,
      coverage:groups.map((g,i)=>g.group+' · '+days[i])};
    return forUpdate?ProjectUpdate.measurement({snapshot,stage,run,groups,days,bounds:b}):snapshot;
  }
  function matchesRun(stage,w,run){
    const key=x=>x&&[x.start,x.intervention,x.end,x.baselineEnd].filter(Boolean).join('/');
    return Number(run.segment)===stage.number&&(!w||key(w)===key(run.did));
  }
  function fromRun(row,run,forUpdate=false){
    if(!projectProgress.canCopy(row)||!hasLinkedExperiment(row)||row.archived)return;
    const stage=activeSegment(row),w=summaryDidWindow(row),method=w?'did':'ordinary';
    if(run){
      if(!matchesRun(stage,w,run))return;
      return overviewRef(row,stage,{...run,analysisMetric:row.analysisMetric},method,'external',forUpdate);
    }
    return overviewRef(row,stage,workspaceSegmentOverview(row),method,'workspace',forUpdate);
  }
  async function readOverviewRun(row){
    if(!projectProgress.canCopy(row)||!hasLinkedExperiment(row)||row.archived)return;
    const method=summaryDidWindow(row)?'did':'ordinary';
    return demoMode?demoExperimentSummary(row,method):
      (await externalRequest(companyId,{view:'summaries',overview:'1',ids:String(row.id)})).runs?.find(r=>String(r.demand)===String(row.id));
  }
  // For recall outside the overview tab, read the same paired summaries. This
  // only reads the last persisted data, and never refreshes an upstream source.
  async function readSnapshot(row,{forUpdate=false}={}){
    if(!projectProgress.canCopy(row)||!hasLinkedExperiment(row)||row.archived)return;
    // The report view may still be showing an earlier poll. Explicit team
    // previews and clipboard checks always read the persisted summary.
    const stage=activeSegment(row),visible=!forUpdate&&cardSnapshot(row,stage);
    if(visible)return visible;
    return fromRun(row,await readOverviewRun(row),forUpdate);
  }
  function analyze(row,sample=null){
    const stage=sample?allSegments(row).find(s=>s.number===sample.segment):activeSegment(row);
    if(!stage||row.archived||workspaceState.access?.publicReadOnly||workspaceState.access?.restricted)return;
    const recent=recall(row,stage.number);
    const ref=sample||recent?.snapshot||(!recent&&cardSnapshot(row,stage))||(!recent&&projectProgress.canCopy(row)?demandReferences(row)
      .filter(r=>r.lines?.length&&Number(r.segment)===stage.number).sort((a,b)=>b.at.localeCompare(a.at))[0]:null);
    const scope=['AD-'+row.id,'第 '+stage.number+' 段',ref?.places?.join('、')||trackPlacements(stage).join('、')||demandPlacementLabel(row),
      '主指标 '+demandProfile(ref?.analysisMetric?{...row,analysisMetric:ref.analysisMetric}:row).metricLabel,
      stage.start&&'SID 切换 '+stage.start].filter(Boolean).join(' · ');
    const groups=knownArms(stage).map(a=>'- '+[a.role==='control'?'对照':'实验',a.name,a.sid&&'SID '+a.sid,
      a.share!=null?'计划流量 '+a.share+'%':''].filter(Boolean).join(' · ')).join('\n');
    const block=ref?snapshotText(row,ref):'';
    const body=templates['实验分析'].replace('## 对比范围',()=> '## 对比范围\n'+scope+'\n'+groups)
      .replace('## 实验数据',()=>ref?'## 实验数据\n'+block:'## 实验数据');
    if(body.length>30000){toast('数据快照超出文档长度，请缩小分析范围后再试');return;}
    const key=ref?.overviewKey||(ref?JSON.stringify([ref.segment,ref.method,ref.source,ref.period,ref.places,ref.versions,ref.comparison,ref.lines]):null);
    const existing=unfinished(row).find(item=>{
      const draft=getDraft(row,item.id);
      return draft.kind==='实验分析'&&draft.analysisKey===key&&draft.segment===stage.number&&
        (!sample||draft.body===body||ref.overviewKey);
    });
    if(existing){window.location.hash=route(row,existing.id);return;}
    const id=blankId(row);
    const draft={title:(row.title+' · 第 '+stage.number+' 段实验分析'+(ref?.comparison?' · '+ref.comparison:'')).slice(0,100),kind:'实验分析',body,
      version:0,analysisKey:key,segment:stage.number,basis:ProjectDocs.basis(ref,block)};
    try{sessionStorage.setItem(draftKey(row,id),JSON.stringify(draft));}
    catch{toast('无法暂存分析草稿，请在项目文档中新建。');return;}
    window.location.hash=route(row,id);
  }
  document.addEventListener('click',event=>{
    const a=event.target.closest?.('[data-vw-new]');
    if(!a)return;
    const row=rows.find(r=>r.id===Number(ProjectSpace.route(a.hash)?.[1]));
    if(row)a.href=route(row,blankId(row));
  });
  function referenced(row,d,version){
    const prior=d.previous?.version===version?d.previous:null;
    return '<div class="vw-tools"><span>引用版本 · v'+version+' · 只读</span>'+
      '<a class="v-link" href="'+esc(route(row,d.id))+'">查看当前版本 v'+d.version+icon('right')+'</a></div>'+
      (globalThis.ProjectLineage?.citationSlot(row,d,version)||'')+
      (prior?article(prior):globalThis.ProjectHistory?.shared(row)?
        '<div data-editions="'+version+'" aria-live="polite"><div class="v-empty">正在核对留存版本…</div></div>':
        '<div class="v-empty"><strong>没有保留 v'+version+' 的完整正文</strong><p>已摘录的句子仍可回到项目手记查看。</p></div>');
  }
  function render(row,id,locked,version=null){
    const list=docs(row),live=list.filter(d=>!d.archived),archive=list.filter(d=>d.archived);
    const current=selected(row,id),draft=getDraft(row,id||current?.id);
    const aside='<aside class="v-card vw-index" data-vw-project="'+row.id+'"><div class="v-line"><h2>文档</h2>'+(!locked?newLink(row):'')+'</div>'+
      (live.length?ProjectLibrary.control():'')+
      prd(row)+(!locked?unfinished(row).map(item=>'<a class="vw-item" href="'+route(row,item.id)+'" '+(item.id===id?'aria-current="page"':'')+'><span>'+esc(item.title)+'<small>继续草稿</small></span></a>').join(''):'')+
      live.map(d=>item(row,d,d.id===current?.id)).join('')+
      (archive.length?'<details '+(current?.archived?'open':'')+'><summary>已归档 · '+archive.length+'</summary>'+archive.map(d=>item(row,d,d.id===current?.id)).join('')+'</details>':'')+
      '<div data-vw-review></div><small>'+(demoMode?'模拟文档保存在当前浏览器。':'文档与需求共享可见范围。')+'</small></aside>';
    const page=version&&current&&version!==current.version?referenced(row,current,version):
      !version&&isNew(id)&&!current&&!locked?editor(row,null,draft):current?
      ((!locked&&draft&&!current.archived?'<div class="vw-resume">有未保存的草稿 '+act('edit','继续编辑','v-link')+'</div>':'')+reader(row,current,locked)):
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
      const account=ProjectSpace.userKey(),demoKey=demoMode?account+suffix(row):'';
      const snapshot=demoKey?localStorage.getItem(demoKey):null;
      if(demoKey)localStorage.setItem(demoKey,JSON.stringify(next));
      const updated={...row,projectDocs:next,updated:at,logs:[...row.logs,{at,text:note}]};
      if(!await save(rows.map(r=>r===row?updated:r))){
        if(demoKey&&localStorage.getItem(demoKey)===JSON.stringify(next)){
          if(snapshot===null)localStorage.removeItem(demoKey);else localStorage.setItem(demoKey,snapshot);
        }
        throw Error('未保存，请核对需求和网络后重试。');
      }
      if(demoMode)try{globalThis.ProjectEditions?.localReferences(row,next);}
      catch{toast('文档已保存，本机空间不足，未能固定引用。');}
      if(row.visibility!=='private')ProjectSync.announce(account,row.id);
    }finally{saving=false;}
  }
  function mount(root,row,id){
    const host=root.querySelector('[data-paper]'),d=selected(row,id),locked=row.archived||workspaceState.access?.publicReadOnly;
    if(!host)return;
    ProjectExtract.mount(host,row,d);
    ProjectLibrary.directory(root,row);
    ProjectLibrary.arrive(row,d);
    const citations=ProjectCitations.mount(host,row);
    globalThis.ProjectEditions?.mount(host,row,d,article,citations);
    globalThis.ProjectLineage?.mountReferences(host,row,null,citations.initial);
    const quoteBox=host.querySelector('[data-quote-review]');
    let wsClientPromise=null;
    const loadWsClient=async()=>{
      if(demoMode)return null;
      if(!wsClientPromise){
        wsClientPromise=import('/api/workspace-client.mjs').then(m=>typeof m?.workspaceClient==='function'?m.workspaceClient({company:companyId}):null).catch(()=>null);
      }
      return wsClientPromise;
    };
    const renderQuoteStatus=(html,isWarn=false)=>{
      if(!quoteBox)return;
      quoteBox.hidden=false;
      quoteBox.className='vw-quote-review'+(isWarn?' is-warn':'');
      quoteBox.innerHTML=html;
    };
    const runQuoteCheck=async(autoMode=false)=>{
      if(!quoteBox||!d||d.archived||demoMode)return;
      const ws=await loadWsClient();
      if(!ws||typeof ws.checkPrdAnalyses!=='function'){
        if(!autoMode)renderQuoteStatus('<div class="vw-qr-head"><strong>实验引用核对</strong><button type="button" class="v-link" data-qr-close>收起</button></div><p>当前服务暂未提供同源实验引用核对接口。</p>');
        return;
      }
      if(!autoMode)renderQuoteStatus('<div class="vw-qr-head"><strong>正在核对本文实验引用…</strong></div>');
      let check;
      try{check=await ws.checkPrdAnalyses({projectId:row.id});}
      catch(error){
        if(!autoMode)renderQuoteStatus('<div class="vw-qr-head"><strong>实验引用核对</strong><button type="button" class="v-link" data-qr-close>收起</button></div><p>'+esc(error.message||'暂时无法核对实验引用。')+'</p>');
        return;
      }
      if(!quoteBox.isConnected)return;
      const items=(check.items||[]).filter(entry=>entry.id===d.id);
      const changed=items.filter(entry=>entry.state==='changed');
      if(!items.length){
        if(!autoMode)renderQuoteStatus('<div class="vw-qr-head"><strong>实验引用核对</strong><button type="button" class="v-link" data-qr-close>收起</button></div><p>本文未识别到带「数据版本」标记的实验引用。</p>');
        return;
      }
      if(!changed.length){
        if(autoMode)return;
        const summary=items.map(i=>i.state==='current'?'第 '+i.line+' 行：当前结果与原引用一致':('第 '+i.line+' 行：'+(i.message||i.state))).join('；');
        renderQuoteStatus('<div class="vw-qr-head"><strong>实验引用已是最新</strong><button type="button" class="v-link" data-qr-close>收起</button></div><p>'+esc(summary)+'</p>');
        return;
      }
      const first=changed[0];
      if(autoMode){
        renderQuoteStatus('<div class="vw-qr-head"><strong>检测到 '+changed.length+' 处实验引用已随数据订正变化</strong><div><button type="button" class="outline" data-qr-inspect>查看前后对照</button><button type="button" class="v-link" data-qr-close>收起</button></div></div><p>原方案记录的实验口径已有新数据，不会自动覆盖正文；请核对前后差异后由本人决定是否更新。</p>',true);
        quoteBox.querySelector('[data-qr-inspect]')?.addEventListener('click',()=>void runQuoteCheck(false));
        quoteBox.querySelector('[data-qr-close]')?.addEventListener('click',()=>{quoteBox.hidden=true;});
        return;
      }
      if(!first.review||typeof ws.reviewPrdAnalysis!=='function'){
        renderQuoteStatus('<div class="vw-qr-head"><strong>检测到实验引用已变化</strong><button type="button" class="v-link" data-qr-close>收起</button></div><p>原口径结果已变化，请结合「实验数据」页核对最新数值后手动更新。</p>',true);
        return;
      }
      let review;
      try{review=await ws.reviewPrdAnalysis(first.review);}
      catch(error){
        renderQuoteStatus('<div class="vw-qr-head"><strong>实验引用对照</strong><button type="button" class="v-link" data-qr-close>收起</button></div><p>'+esc(error.message||'未能读取前后对照，请刷新后重试。')+'</p>',true);
        return;
      }
      if(!quoteBox.isConnected)return;
      const ranges=(review.comparison?.ranges||[]).map(r=>{
        const title=r.range==='exploratory'?'探索性筛选（不替代默认放量依据）':'默认范围';
        const badge=r.changed?'<span class="vw-qr-badge is-changed">结果有变化</span>':'<span class="vw-qr-badge">显示数值未变</span>';
        const before=(r.before||[]).map(l=>'<div>'+esc(l)+'</div>').join('');
        const after=(r.after||[]).map(l=>'<div>'+esc(l)+'</div>').join('');
        return '<div class="vw-qr-range"><div class="vw-qr-rhead"><strong>'+esc(title)+'</strong>'+badge+'</div>'+
          '<div class="vw-qr-cols"><div><small>原方案引用（v'+esc(String(review.target.priorVersion))+'）</small>'+before+'</div>'+
          '<div><small>最新入库结果（'+esc(review.comparison.asOf||'')+'）</small>'+after+'</div></div></div>';
      }).join('');
      renderQuoteStatus('<div class="vw-qr-head"><strong>实验引用前后对照 · 第 '+esc(String(review.comparison?.segment||1))+' 段</strong><button type="button" class="v-link" data-qr-close>收起</button></div>'+
        ranges+'<div class="vw-qr-actions">'+(!locked?'<button type="button" class="outline" data-qr-preview>预览更新正文</button>':'')+
        '<small>仅替换核对过的确定性实验段落，保留您的文字结论与历史版本。</small></div><div data-qr-proposal></div>',true);
      quoteBox.querySelector('[data-qr-close]')?.addEventListener('click',()=>{quoteBox.hidden=true;});
      const previewBtn=quoteBox.querySelector('[data-qr-preview]');
      const propBox=quoteBox.querySelector('[data-qr-proposal]');
      previewBtn?.addEventListener('click',async()=>{
        previewBtn.disabled=true;
        const edit={projectId:row.id,change:{operation:'refresh',id:review.target.id,version:review.target.version,priorVersion:review.target.priorVersion,reviewKey:review.target.reviewKey}};
        try{
          const proposal=await ws.previewPrd(edit);
          if(!propBox.isConnected)return;
          const summaryLines=(proposal.preview?.changes||proposal.preview?.summary||[]).map(s=>'<li>'+esc(typeof s==='string'?s:JSON.stringify(s))+'</li>').join('');
          propBox.innerHTML='<div class="vw-qr-preview"><p><strong>更新预览就绪</strong>（确认后将保存为新版本，不覆盖历史版本；若期间有人改稿将自动拦截）</p>'+
            (summaryLines?'<ul>'+summaryLines+'</ul>':'')+'<div class="vw-qr-actions"><button type="button" class="primary" data-qr-apply>确认保存为新版本</button><button type="button" class="v-link" data-qr-cancel>取消</button></div></div>';
          propBox.querySelector('[data-qr-cancel]')?.addEventListener('click',()=>{propBox.innerHTML='';previewBtn.disabled=false;});
          const applyBtn=propBox.querySelector('[data-qr-apply]');
          applyBtn?.addEventListener('click',async()=>{
            applyBtn.disabled=true;
            try{
              await ws.applyPrd({...edit,approval:proposal.approval,confirmed:true,eventId:'ui-qr-'+activityUuid()});
              toast('已按最新实验结果更新方案并保留历史版本');
              await ProjectSpace.reload(row,()=>true);
            }catch(err){
              propBox.innerHTML='<p class="exp-error" role="alert">'+esc(err.status===409?'文档或数据在确认期间已变化，旧预览已失效，请重新核对最新版本。':(err.message||'保存未完成，请重试。'))+'</p>';
              previewBtn.disabled=false;
            }
          });
        }catch(err){
          propBox.innerHTML='<p class="exp-error" role="alert">'+esc(err.status===409?'文档或数据已变化，请重新核对最新版本。':(err.message||'未能生成更新预览。'))+'</p>';
          previewBtn.disabled=false;
        }
      });
    };
    if(!demoMode&&d&&!d.archived&&d.body?.includes('数据版本'))void runQuoteCheck(true);
    const slot=d?.id||id,key=draftKey(row,slot);
    let base=d?.version||0,basis;
    function fields(form){
      return {title:form.elements.title.value,kind:form.elements.kind.value,body:form.elements.body.value,version:base,basis,assistant:d?.assistant||getDraft(row,slot)?.assistant};
    }
    function remember(form){
      const hint=form.querySelector('[data-draft]');
      try{
        const current=fields(form);
        sessionStorage.setItem(key,JSON.stringify({...getDraft(row,slot),...current}));
        hint.textContent=basis&&(current.kind!=='实验分析'||!ProjectDocs.retained(basis,current.body))?
          '快照或类型已修改，保存后将解除数据关联。':'草稿已暂存至当前标签页 · Ctrl / ⌘ S 保存';
      }
      catch{hint.textContent='无法暂存草稿，请先保存文档再离开。';}
    }
    function leave(){
      if(!d&&isNew(id))window.location.hash=route(row);
      else ProjectSpace.render();
    }
    function bind(form,restore){
      const draft=getDraft(row,slot);base=draft?.version??d?.version??0;
      basis=(restore||draft||d)?.basis;
      const input=form.elements.body;
      function tips(){
        const message=ProjectDocs.lengthWarning(input.value);
        const alert=form.querySelector('[data-vw-length]');
        alert.hidden=!message;alert.textContent=message;
        form.querySelector('[type=submit]').disabled=!!message;
        form.querySelector('[data-vw=preview]').disabled=!!message;
        if(message)form.querySelector('[data-vw-minutes]').hidden=true;
        else ProjectExtract.preview(form,(restore||draft||d)?.assistant);
      }
      form.oninput=()=>{tips();remember(form);};tips();
      form.onkeydown=e=>{if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();form.requestSubmit();}};
      form.onsubmit=async e=>{
        e.preventDefault();if(saving)return;
        if(ProjectDocs.lengthWarning(input.value)){tips();input.focus();return;}
        const values=fields(form),docId=d?.id||activityUuid(),where=window.location.hash;
        if(!values.title.trim()){form.elements.title.focus();toast('请填写文档标题');return;}
        const button=form.querySelector('[type=submit]');
        button.disabled=true;form.setAttribute('inert','');
        try{
          if(draft?.reviewProof){
            try{await ProjectReviews.verifyDraft(row,draft.reviewProof);}
            catch(error){
              const hint=form.querySelector('[data-draft]'),local=getDraft(row,slot);
              hint.textContent=error.message+' ';
              if(local?.body===values.body&&local.title===values.title&&local.kind===values.kind){
                const link=document.createElement('a');
                link.className='v-link';
                link.href=ProjectSpace.path(row);
                link.textContent='返回项目核对提醒';
                hint.append(link);
              }
              toast('暂未保存，请核对复核依据。');
              return;
            }
            if(!form.isConnected||where!==window.location.hash)return;
          }
          await persist(row,docId,base,(list,at)=>ProjectDocs.put(list,{...values,id:docId},at),(d?'更新':'新建')+'项目文档「'+values.title.trim()+'」');
          try{sessionStorage.removeItem(key);}catch{}
          if(where===window.location.hash){
            if(!d&&values.kind==='会议纪要')ProjectExtract.reviewAfterSave(row,docId);
            if(where===route(row,docId))ProjectSpace.render();
            else window.location.hash=route(row,docId);
          }
          toast('已保存项目文档');
        }catch(error){form.querySelector('[data-draft]').textContent=error.message;toast(error.message);}
        finally{button.disabled=false;form.removeAttribute('inert');}
      };
      let positioned=false;
      input.addEventListener('focus',()=>{positioned=true;});
      function insert(text,quote=false){
        if(!text)return;
        const s=input.value,heading=/^## 实验数据[ \t]*$/m.exec(s);
        const target=quote&&!positioned&&heading?heading.index+heading[0].length:
          positioned?input.selectionStart:s.length;
        const left=s.slice(0,target),right=s.slice(target);
        const space=part=>part?'\n'.repeat(Math.max(0,2-(part.match(/\n*$/)?.[0].length||0))):'';
        const block=space(left)+text+(right?'\n'.repeat(Math.max(0,2-right.match(/^\n*/)[0].length)):'');
        if(s.length+block.length>30000){toast('文档过长，请先精简内容');return;}
        input.setRangeText(block,target,target,'end');input.focus();positioned=false;tips();remember(form);
      }
      globalThis.ProjectLineage?.handover?.(form,row,insert);
      input.addEventListener('click',()=>{positioned=true;});
      input.addEventListener('keydown',()=>{positioned=true;});
      form.onclick=e=>{
        const btn=e.target.closest('[data-vw]'),a=btn?.dataset.vw;
        if(a==='preview'){
          const preview=form.querySelector('article');
          preview.hidden=!preview.hidden;input.hidden=!preview.hidden;form.querySelector('.vw-insert').hidden=!preview.hidden;
          btn.textContent=preview.hidden?'预览':'继续编辑';
          preview.innerHTML=preview.hidden?'':ProjectDocs.markdown(input.value)||'<p>暂无正文</p>';
          void citations(preview.hidden);
        }
        if(a==='recover'){
          const panel=btn.closest('[data-vw-recovery]');
          const text=panel.querySelector('p').textContent;
          const note='\n\n> 旧版补充，待按新数据核对\n> '+text.replace(/\r?\n/g,'\n> ');
          if(input.value.length+note.length>ProjectDocs.maxBody)return toast('内容过长，请手动选取补充。');
          input.value+=note;
          panel.remove();tips();remember(form);
          input.focus();input.setSelectionRange(input.value.length,input.value.length);
          input.scrollTop=input.scrollHeight;
          return;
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
          if(ref)insert(snapshotText(row,ref),true);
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
      if(a==='quote-review'){void runQuoteCheck(false);return;}
      if(a==='download'){
        const url=URL.createObjectURL(new Blob(['# '+d.title+'\n\n'+d.body],{type:'text/markdown;charset=utf-8'}));
        const link=document.createElement('a');link.href=url;link.download=d.title.replace(/[\\/:*?"<>|]/g,'-')+'.md';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
      }
      if(a==='previous'&&d.previous){
        host.innerHTML='<div class="vw-tools">上一版 · v'+d.previous.version+'<div>'+act('back','当前版本')+(!locked&&!d.archived?act('restore','用此版编辑'):'')+'</div></div>'+article(d.previous);
        void citations();
      }
      if(a==='back')ProjectSpace.render();
      if(locked)return;
      if(a==='follow'&&!d.archived&&row.visibility!=='private'&&row.state!=='已结束'){
        ProjectExtract.follow(host,row,d);
        return;
      }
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
        const form=host.querySelector('form');bind(form,a==='restore'?d.previous:null);
        if(a==='restore'){base=d.version;remember(form);}
        form.elements.body.focus();
      }
    };
    const form=host.querySelector('form');if(form)bind(form);
  }
  return {recent,render,mount,analyze,reviewDraft,capture,recall,latestReport,docs,assistantDraft,inputDraft,cardSnapshot,readSnapshot,readOverviewRun,matchesRun,fromRun};
})();

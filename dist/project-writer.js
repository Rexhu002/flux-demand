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
  const canWorkspaceV3=row=>!demoMode&&typeof canUseWorkAssistant==='function'&&canUseWorkAssistant()&&
    !workspaceState?.access?.restricted&&!workspaceState?.access?.publicReadOnly&&row&&!row.archived&&row.visibility!=='private';
  function reader(row,d,locked){
    const v3=!locked&&!d.archived&&canWorkspaceV3(row);
    return '<div class="vw-tools"><span>'+d.kind+' · v'+d.version+' · '+esc(savedDay(d.updated))+'</span><div>'+
      (v3?'<button type="button" class="v-link" data-ws-panel="rewrite" aria-expanded="false">单行改写</button>'+
        '<button type="button" class="v-link" data-ws-panel="versions" aria-expanded="false">版本与恢复</button>'+
        '<button type="button" class="v-link" data-ws-panel="quotes" aria-expanded="false">核对引用</button>':'')+
      (globalThis.ProjectHistory?.shared(row)?'<button type="button" class="v-link" data-open-editions aria-expanded="false">版本留存</button>':'')+
      (d.previous?act('previous','上一版','v-link'):'')+act('download','下载 MD','v-link')+
      (!locked&&!d.archived&&row.visibility!=='private'&&row.state!=='已结束'?
        act('follow',icon('flag')+' 记录跟进','outline'):'')+
      (!locked?act('archive',d.archived?'恢复文档':'归档','v-link')+(!d.archived?act('edit','编辑','primary'):''):'')+
      '</div></div><section data-ws-host hidden class="ws-panel" aria-live="polite"></section><section data-editions hidden class="vh-editions" aria-live="polite"></section>'+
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
      (!locked&&live.length&&canWorkspaceV3(row)?'<button type="button" class="outline ws-side-check" data-ws-project-check>核对项目实验引用</button>':'')+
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
    if(!locked&&d&&!d.archived&&canWorkspaceV3(row))mountWorkspacePanels(root,host,row,d);
  }

  // --- Workspace V3.2/V3.3/#44 client, inline PRD panels, quote review & shared-scope Explorer ---
  let wsCache=null,wsGen=0;
  const wsSharedScopes=new Map();
  function resetWorkspace(){wsGen++;wsCache=null;wsSharedScopes.clear();}
  function wsScopeKey(row){
    const stage=row&&typeof activeSegment==='function'?activeSegment(row):null;
    return JSON.stringify([ProjectSpace.userKey(),companyId||'default',row?.id||0,stage?.number||0]);
  }
  function sharedSelection(row){return row?wsSharedScopes.get(wsScopeKey(row))||null:null;}
  async function loadWorkspaceClient(){
    const key=ProjectSpace.userKey(),company=companyId||'default',gen=wsGen;
    if(wsCache&&wsCache.key===key&&wsCache.company===company)return wsCache.client;
    let mod;
    try{mod=await import('/api/workspace-client.mjs');}
    catch{throw Error('当前服务未提供工作区客户端（/api/workspace-client.mjs），已保留原有流程。');}
    if(gen!==wsGen||key!==ProjectSpace.userKey()||company!==(companyId||'default'))throw Error('账号或公司已切换，请重新操作。');
    if(typeof mod?.workspaceClient!=='function')throw Error('工作区客户端版本不兼容，请刷新后重试。');
    const client=mod.workspaceClient({company});
    wsCache={key,company,client};
    return client;
  }
  async function wsReloadAfterApply(row,targetDocId){
    const key=ProjectSpace.userKey(),company=companyId||'default';
    if(demoMode)return;
    const fresh=await workspaceRequest('GET',undefined,'work');
    if(key!==ProjectSpace.userKey()||company!==(companyId||'default'))return;
    workspaceState=fresh;
    if(browserReportStorage())restoreBrowserReportSnapshots();
    updateRowsFromDatabase();
    const updated=rows.find(r=>r.id===row.id);
    if(updated&&targetDocId)window.location.hash=route(updated,targetDocId);
    ProjectSpace.render();
  }
  function wsDiffHtml(diff,note=''){
    if(!diff)return '';
    const lineInfo=diff.line?'第 '+diff.line+' 行起':'内容变化';
    const removed=typeof diff.removed==='string'?diff.removed:'';
    const added=typeof diff.added==='string'?diff.added:'';
    return '<div class="ws-diff"><small>'+esc(lineInfo)+(diff.truncated?' · 差异较长已截断，请展开全文核对':'')+(note?' · '+esc(note):'')+'</small>'+
      (removed?'<pre class="ws-diff-del">- '+esc(removed)+'</pre>':'')+
      (added?'<pre class="ws-diff-add">+ '+esc(added)+'</pre>':'')+
      (!removed&&!added?'<small>正文无文本变化。</small>':'')+'</div>';
  }
  function wsMetricUnit(metric){
    if(metric==='cost'||metric==='cpa'||metric==='spend')return ' 元';
    if(metric==='ctr'||metric==='cvr')return '%';
    return '';
  }
  function wsFormatVal(val,metric){
    if(val===null||val===undefined||Number.isNaN(Number(val)))return '缺失';
    const n=Number(val);
    const str=Number.isInteger(n)?String(n):String(Number(n.toFixed(2)));
    return str+wsMetricUnit(metric);
  }
  function wsFormatDelta(val,metric='',unit='%'){
    if(val===null||val===undefined||Number.isNaN(Number(val)))return '<span class="ws-flat">不可比</span>';
    const n=Number(val);
    const isZero=Math.abs(n)<1e-9;
    const num=isZero?'0':(n>0?'+':'')+(Number.isInteger(n)?String(n):n.toFixed(2));
    const cls=isZero?'ws-flat':n>0?'ws-up':'ws-down';
    const arrow=isZero?'':n>0?'↑ ':'↓ ';
    const cpaNote=metric==='cpa'&&!isZero?(n<0?'（成本下降 · 正向）':'（成本上升 · 风险）'):'';
    return '<span class="'+cls+'">'+arrow+num+unit+esc(cpaNote)+'</span>';
  }
  function wsGroupName(options,role,index){
    const list=Array.isArray(options)?options:[];
    const hit=list.find(g=>g&&(g.role===role||!g.role)&&Number(g.index)===Number(index));
    if(hit&&(hit.name||hit.label))return hit.name||hit.label;
    return (role==='control'?'对照组':'实验组')+(index!=null?' '+index:'');
  }
  function wsStateLabel(state){
    return {changed:['可预览更新','ws-badge-changed'],current:['已是最新','ws-badge-current'],
      waiting:['数据不足','ws-badge-waiting'],manual:['需人工核对','ws-badge-manual']}[state]||[String(state||'未知'),'ws-badge-waiting'];
  }
  function wsNonEmptyLines(body){
    return String(body||'').split(/\r?\n/).map((text,i)=>({line:i+1,text})).filter(x=>x.text.trim().length>0);
  }
  async function wsFetchModels(){
    try{
      const r=await fetch('/api/assistant/models?company='+encodeURIComponent(companyId||'default'),{credentials:'same-origin',cache:'no-store'});
      if(!r.ok)return [];
      const data=await r.json();
      return Array.isArray(data?.models)?data.models:Array.isArray(data?.items)?data.items:[];
    }catch{return [];}
  }
  function wsRenderAnalysisCard(title,block,groupOptions=[]){
    if(!block)return '<div class="ws-result-box"><strong>'+esc(title)+'</strong><small class="ws-status">暂无可展示结果。</small></div>';
    const cov=block.coverage||block.selectedCoverage||{};
    const method=cov.method||'ordinary';
    const metric=cov.analysisMetric||cov.metric||'cost';
    const opts=Array.isArray(block.groupOptions)&&block.groupOptions.length?block.groupOptions:groupOptions;
    const comps=block.summary?.comparisons||[];
    const caveats=block.caveats||block.summary?.caveats||[];
    const gaps=Array.isArray(cov.gaps)?cov.gaps:[];
    const meta=[
      method==='did'?'DID':'普通实验',
      cov.segment?'第 '+cov.segment+' 段':'',
      method==='did'&&cov.baselineDays!=null?'干预前 '+cov.baselineDays+(cov.expected?.pre!=null?'/'+cov.expected.pre:'')+' 天':'',
      cov.pairedDays!=null?(method==='did'?'干预后 ':'配对 ')+cov.pairedDays+(cov.expected?.post!=null?'/'+cov.expected.post:'')+' 天':'',
      cov.pairedThrough?'截至 '+cov.pairedThrough:'',
      cov.allocation==='unknown'?'入组未知（未折算）':''
    ].filter(Boolean).join(' · ');
    let rowsHtml='';
    if(comps.length){
      if(method==='did'){
        rowsHtml='<table class="ws-metric-table"><thead><tr><th>比较组</th><th>推算日均</th><th>净变化</th><th>相对净变化（涨红跌绿）</th></tr></thead><tbody>'+
          comps.map(c=>{
            const label=c.group||c.name||(wsGroupName(opts,'treatment',c.treatment)+' 对比 '+wsGroupName(opts,'control',c.control));
            return '<tr><td>'+esc(label)+'</td><td>'+esc(wsFormatVal(c.reference,metric))+'</td><td>'+
              esc(wsFormatVal(c.effect,metric))+'</td><td>'+wsFormatDelta(c.relative,metric,'%')+'</td></tr>';
          }).join('')+'</tbody></table>';
      }else{
        rowsHtml='<table class="ws-metric-table"><thead><tr><th>比较组</th><th>对照值</th><th>实验值</th><th>相对变化（涨红跌绿）</th></tr></thead><tbody>'+
          comps.map(c=>{
            const label=c.group||c.name||(wsGroupName(opts,'treatment',c.treatment)+' 对比 '+wsGroupName(opts,'control',c.control));
            return '<tr><td>'+esc(label)+'</td><td>'+esc(wsFormatVal(c.controlValue,metric))+'</td><td>'+
              esc(wsFormatVal(c.treatmentValue,metric))+'</td><td>'+wsFormatDelta(c.relative,metric,'%')+'</td></tr>';
          }).join('')+'</tbody></table>';
      }
    }else{
      rowsHtml='<small class="ws-status">'+(block.state==='waiting'?'待产出或配对不足，暂不可比。':'当前条件下无完整可比结果。')+'</small>';
    }
    return '<div class="ws-result-box"><strong>'+esc(title)+'</strong><small class="ws-status">'+esc(meta||'未折算原值')+'</small>'+rowsHtml+
      (gaps.length?'<small class="ws-status">缺口：'+esc(gaps.join('、'))+'</small>':'')+
      (caveats.length?'<small class="ws-status">注意：'+esc(caveats.join('；'))+'</small>':'')+'</div>';
  }
  function mountWorkspacePanels(root,host,row,d){
    const panel=host.querySelector('[data-ws-host]');
    if(!panel)return;
    const ownerKey=ProjectSpace.userKey(),projectId=row.id,docId=d.id;
    let activeTab='',reqId=0;
    const alive=id=>id===reqId&&panel.isConnected&&ownerKey===ProjectSpace.userKey();
    function setTab(name){
      activeTab=activeTab===name?'':name;
      for(const b of host.querySelectorAll('[data-ws-panel]'))b.setAttribute('aria-expanded',String(b.dataset.wsPanel===activeTab));
      panel.hidden=!activeTab;
      if(!activeTab){panel.replaceChildren();return;}
      const id=++reqId;
      panel.innerHTML='<div class="ws-head"><h3>正在加载…</h3><button type="button" class="v-link" data-ws-close>收起</button></div>';
      if(activeTab==='rewrite')void openRewrite(id);
      else if(activeTab==='versions')void openVersions(id);
      else if(activeTab==='quotes')void openQuotes(id,false);
    }
    host.addEventListener('click',e=>{
      const btn=e.target.closest?.('[data-ws-panel]');
      if(btn){e.stopPropagation();setTab(btn.dataset.wsPanel);}
    });
    const sideBtn=root.querySelector('[data-ws-project-check]');
    if(sideBtn)sideBtn.addEventListener('click',()=>{
      activeTab='quotes';
      for(const b of host.querySelectorAll('[data-ws-panel]'))b.setAttribute('aria-expanded',String(b.dataset.wsPanel==='quotes'));
      panel.hidden=false;
      void openQuotes(++reqId,true);
      panel.scrollIntoView({block:'nearest'});
    });
    panel.addEventListener('click',e=>{if(e.target.closest?.('[data-ws-close]'))setTab('');});

    async function openRewrite(id){
      let ws,models=[];
      try{[ws,models]=await Promise.all([loadWorkspaceClient(),wsFetchModels()]);}
      catch(err){if(alive(id))panel.innerHTML='<div class="ws-head"><h3>单行改写</h3><button type="button" class="v-link" data-ws-close>收起</button></div><p class="ws-status" data-tone="error">'+esc(err.message)+'</p>';return;}
      if(!alive(id))return;
      if(typeof ws.previewPrd!=='function'||typeof ws.applyPrd!=='function'){
        panel.innerHTML='<div class="ws-head"><h3>单行改写</h3><button type="button" class="v-link" data-ws-close>收起</button></div><p class="ws-status">当前服务端暂不支持单行预览写入，请使用常规「编辑」。</p>';
        return;
      }
      const lines=wsNonEmptyLines(d.body);
      if(!lines.length){
        panel.innerHTML='<div class="ws-head"><h3>单行改写</h3><button type="button" class="v-link" data-ws-close>收起</button></div><p class="ws-status">当前文档暂无正文行可改写，请先编辑正文。</p>';
        return;
      }
      const hasModel=models.length>0&&typeof ws.preview==='function'&&typeof ws.ask==='function'&&typeof ws.createThread==='function';
      panel.innerHTML='<div class="ws-head"><h3>单行改写 · '+esc(d.title)+'（当前 v'+d.version+'）</h3><button type="button" class="v-link" data-ws-close>收起</button></div>'+
        '<div class="ws-col"><label><small>选择要改写的原文行（必须为文档内唯一行）</small>'+
        '<select data-ws-line>'+lines.map(x=>'<option value="'+x.line+'">第 '+x.line+' 行 · '+esc(x.text.slice(0,68))+'</option>').join('')+'</select></label>'+
        (hasModel?'<div class="ws-row"><select data-ws-model aria-label="选择公司模型">'+models.map(m=>{const mid=typeof m==='string'?m:(m.id||m.name||'');const mlabel=typeof m==='string'?m:(m.label||m.name||m.id||'');return '<option value="'+esc(mid)+'">'+esc(mlabel)+'</option>';}).join('')+'</select>'+
          '<input type="text" data-ws-ask-q placeholder="告诉助理如何改写这一行（先预览发送内容，确认后才调用模型）">'+
          '<button type="button" class="outline" data-ws-model-preview>助理建议</button></div>':'<small class="ws-status">未检测到可用公司模型，可直接改写并预览差异确认保存。</small>')+
        '<div data-ws-model-box hidden class="ws-col"></div>'+
        '<label><small>修改后的新句子（确认保存前可随时取消或改写）</small><textarea data-ws-after>'+esc(lines[0].text)+'</textarea></label>'+
        '<div class="ws-row"><button type="button" class="outline" data-ws-prd-preview>预览改动</button><span class="ws-status" data-ws-msg role="status"></span></div>'+
        '<div data-ws-prd-box hidden class="ws-col"></div></div>';
      const lineSel=panel.querySelector('[data-ws-line]'),afterEl=panel.querySelector('[data-ws-after]');
      const msgEl=panel.querySelector('[data-ws-msg]'),prdBox=panel.querySelector('[data-ws-prd-box]'),modelBox=panel.querySelector('[data-ws-model-box]');
      let pendingPrd=null,pendingAsk=null,threadRef=null;
      const currentLine=()=>lines.find(x=>x.line===Number(lineSel.value))||lines[0];
      lineSel.onchange=()=>{afterEl.value=currentLine().text;pendingPrd=null;pendingAsk=null;prdBox.hidden=true;modelBox.hidden=true;msgEl.textContent='';};
      afterEl.oninput=()=>{pendingPrd=null;prdBox.hidden=true;};
      panel.querySelector('[data-ws-model-preview]')?.addEventListener('click',async()=>{
        const q=panel.querySelector('[data-ws-ask-q]')?.value?.trim()||'';
        const model=panel.querySelector('[data-ws-model]')?.value||'';
        if(!q){msgEl.dataset.tone='error';msgEl.textContent='请先输入改写要求。';return;}
        const picked=currentLine();
        msgEl.dataset.tone='';msgEl.textContent='正在生成发送预览（尚未请求模型）…';
        try{
          if(!threadRef){
            const created=await ws.createThread({work:{projectIds:[projectId]}});
            if(!alive(id))return;
            threadRef={id:created.thread.id,revision:created.thread.revision};
          }
          const askInput={id:threadRef.id,revision:threadRef.revision,model,question:q,rewrite:{projectId,id:docId,version:d.version,line:picked.line}};
          const prev=await ws.preview(askInput);
          if(!alive(id))return;
          pendingAsk={input:askInput,token:prev.token,eventId:activityUuid()};
          msgEl.textContent='';
          modelBox.hidden=false;
          modelBox.innerHTML='<div class="ws-diff"><strong>即将发送给模型（'+esc(model)+'）的实际内容</strong><small>仅包含选中第 '+picked.line+' 行与本轮要求，不带历史草稿。</small>'+
            '<pre class="ws-prompt">'+esc(typeof prev.prompt==='string'?prev.prompt:JSON.stringify(prev.prompt,null,2))+'</pre>'+
            '<div class="ws-row"><button type="button" class="primary" data-ws-ask-confirm>确认发送给模型</button><button type="button" class="outline" data-ws-ask-cancel>取消发送</button></div></div>';
        }catch(err){if(alive(id)){msgEl.dataset.tone='error';msgEl.textContent=err.message;}}
      });
      modelBox.addEventListener('click',async e=>{
        if(e.target.closest?.('[data-ws-ask-cancel]')){pendingAsk=null;modelBox.hidden=true;modelBox.replaceChildren();return;}
        const confirmBtn=e.target.closest?.('[data-ws-ask-confirm]');
        if(!confirmBtn||!pendingAsk)return;
        confirmBtn.disabled=true;msgEl.dataset.tone='';msgEl.textContent='正在等待模型建议…';
        try{
          const res=await ws.ask({...pendingAsk.input,token:pendingAsk.token,eventId:pendingAsk.eventId});
          if(!alive(id))return;
          threadRef={id:threadRef.id,revision:res.revision};
          const answer=(res.turn?.answer||'').trim();
          pendingAsk=null;modelBox.hidden=true;modelBox.replaceChildren();
          if(answer){afterEl.value=answer;msgEl.dataset.tone='ok';msgEl.textContent='已填入模型建议（尚未保存），请核对并点击「预览改动」。';}
        }catch(err){if(alive(id)){confirmBtn.disabled=false;msgEl.dataset.tone='error';msgEl.textContent=err.message;}}
      });
      panel.querySelector('[data-ws-prd-preview]').addEventListener('click',async()=>{
        const picked=currentLine(),nextText=afterEl.value;
        if(nextText===picked.text){msgEl.dataset.tone='error';msgEl.textContent='内容未变化，请修改后再预览。';return;}
        msgEl.dataset.tone='';msgEl.textContent='正在生成方案改动预览…';
        try{
          const input={projectId,change:{operation:'replace',id:docId,version:d.version,before:picked.text,after:nextText}};
          const plan=await ws.previewPrd(input);
          if(!alive(id))return;
          pendingPrd={input,approval:plan.approval,eventId:activityUuid()};
          msgEl.textContent='';
          prdBox.hidden=false;
          prdBox.innerHTML='<strong>改动预览（v'+d.version+' → v'+(d.version+1)+'）</strong>'+
            wsDiffHtml(plan.preview?.diff||{line:picked.line,removed:picked.text,added:nextText},'确认前不会写入文档')+
            (plan.preview?.diff?.truncated?'<details><summary>展开目标全文</summary><pre class="ws-prompt">'+esc(plan.preview.body||'')+'</pre></details>':'')+
            '<div class="ws-row"><button type="button" class="primary" data-ws-prd-confirm>确认保存改动</button><button type="button" class="outline" data-ws-prd-cancel>取消</button></div>';
        }catch(err){
          if(!alive(id))return;
          msgEl.dataset.tone='error';
          msgEl.textContent=err.status===409?'文档已被其他标签页或成员更新（409），已保留你的输入。请刷新最新版本后重新核对。':err.message;
        }
      });
      prdBox.addEventListener('click',async e=>{
        if(e.target.closest?.('[data-ws-prd-cancel]')){pendingPrd=null;prdBox.hidden=true;prdBox.replaceChildren();msgEl.textContent='已取消，未写入文档。';return;}
        const btn=e.target.closest?.('[data-ws-prd-confirm]');
        if(!btn||!pendingPrd)return;
        btn.disabled=true;msgEl.dataset.tone='';msgEl.textContent='正在保存…';
        try{
          const receipt=await ws.applyPrd({...pendingPrd.input,approval:pendingPrd.approval,confirmed:true,eventId:pendingPrd.eventId});
          if(!alive(id))return;
          toast('已保存为 v'+receipt.version);
          await wsReloadAfterApply(row,docId);
        }catch(err){
          if(!alive(id))return;
          btn.disabled=false;msgEl.dataset.tone='error';
          if(err.status===409){
            msgEl.innerHTML='文档版本已变化（409），已保留当前输入。 <button type="button" class="v-link" data-ws-reload>刷新最新版本</button>';
          }else msgEl.textContent=err.message+'（可重试，沿用同一幂等键不重复保存）';
        }
      });
      panel.addEventListener('click',async e=>{
        if(e.target.closest?.('[data-ws-reload]'))await wsReloadAfterApply(row,docId);
      });
    }

    async function openVersions(id){
      let ws,res;
      try{
        ws=await loadWorkspaceClient();
        if(typeof ws.listPrdVersions!=='function')throw Error('当前服务端暂不支持版本列表接口。');
        res=await ws.listPrdVersions({projectId,id:docId,limit:30});
      }catch(err){if(alive(id))panel.innerHTML='<div class="ws-head"><h3>版本与恢复</h3><button type="button" class="v-link" data-ws-close>收起</button></div><p class="ws-status" data-tone="error">'+esc(err.message)+'</p>';return;}
      if(!alive(id))return;
      const items=res.items||[];
      const opts=items.map(v=>'<option value="'+v.version+'">v'+v.version+(v.version===d.version?'（当前）':'')+' · '+esc(savedDay(v.updated||d.updated))+'</option>').join('');
      const fromDef=items[1]?.version||items[0]?.version||d.version;
      panel.innerHTML='<div class="ws-head"><h3>历史版本、对比与恢复（共 '+items.length+' 版）</h3><button type="button" class="v-link" data-ws-close>收起</button></div>'+
        (items.length>=2&&typeof ws.comparePrdVersions==='function'?
          '<div class="ws-row"><select data-ws-from aria-label="对比起始版本">'+opts+'</select><span>→</span><select data-ws-to aria-label="对比目标版本">'+opts+'</select><button type="button" class="outline" data-ws-compare>对比两版</button></div>':'')+
        '<div data-ws-compare-box hidden class="ws-col"></div>'+
        '<div class="ws-list">'+items.map(v=>'<div class="ws-item"><div class="ws-item-main"><strong>v'+v.version+' · '+esc(v.title||d.title)+(v.version===d.version?' <span class="ws-badge ws-badge-current">当前版</span>':'')+'</strong>'+
          '<small>'+esc(v.kind||d.kind)+' · '+esc(savedDay(v.updated||d.updated))+'</small></div>'+
          '<div class="ws-row"><button type="button" class="v-link" data-ws-read="'+v.version+'">查看原文</button>'+
          (v.version!==d.version&&typeof ws.previewPrd==='function'?'<button type="button" class="outline" data-ws-restore-prev="'+v.version+'">预览恢复</button>':'')+'</div></div>').join('')+'</div>'+
        '<div data-ws-restore-box hidden class="ws-col"></div><span class="ws-status" data-ws-vmsg role="status"></span>';
      const fromSel=panel.querySelector('[data-ws-from]'),toSel=panel.querySelector('[data-ws-to]');
      if(fromSel)fromSel.value=String(fromDef);
      if(toSel)toSel.value=String(items[0]?.version||d.version);
      const cmpBox=panel.querySelector('[data-ws-compare-box]'),restBox=panel.querySelector('[data-ws-restore-box]'),vmsg=panel.querySelector('[data-ws-vmsg]');
      let pendingRestore=null;
      panel.querySelector('[data-ws-compare]')?.addEventListener('click',async()=>{
        const from=Number(fromSel.value),to=Number(toSel.value);
        vmsg.dataset.tone='';vmsg.textContent='正在对比 v'+from+' 与 v'+to+'…';
        try{
          const cmp=await ws.comparePrdVersions({projectId,id:docId,from,to});
          if(!alive(id))return;
          vmsg.textContent='';cmpBox.hidden=false;
          cmpBox.innerHTML='<strong>版本对比：v'+from+' → v'+to+'</strong>'+wsDiffHtml(cmp.diff)+
            (cmp.diff?.truncated?'<button type="button" class="v-link" data-ws-read-pair="'+from+','+to+'">截断差异 · 读取两版全文</button>':'');
        }catch(err){if(alive(id)){vmsg.dataset.tone='error';vmsg.textContent=err.message;}}
      });
      panel.addEventListener('click',async e=>{
        const readPair=e.target.closest?.('[data-ws-read-pair]');
        if(readPair){
          const [a,b]=readPair.dataset.wsReadPair.split(',').map(Number);
          const [da,db]=await Promise.all([ws.readDocument({projectId,id:docId,version:a}),ws.readDocument({projectId,id:docId,version:b})]);
          if(!alive(id))return;
          cmpBox.insertAdjacentHTML('beforeend','<div class="ws-compare-grid"><div class="ws-result-box"><strong>v'+a+' 全文</strong><pre class="ws-prompt">'+esc(da.document?.text||'')+'</pre></div><div class="ws-result-box"><strong>v'+b+' 全文</strong><pre class="ws-prompt">'+esc(db.document?.text||'')+'</pre></div></div>');
          readPair.remove();return;
        }
        const readBtn=e.target.closest?.('[data-ws-read]');
        if(readBtn){
          const v=Number(readBtn.dataset.wsRead);
          vmsg.dataset.tone='';vmsg.textContent='正在读取 v'+v+' 原文…';
          try{
            const resDoc=await ws.readDocument({projectId,id:docId,version:v});
            if(!alive(id))return;
            vmsg.textContent='';restBox.hidden=false;
            restBox.innerHTML='<div class="ws-diff"><strong>历史版本 v'+v+' 只读原文</strong><pre class="ws-prompt">'+esc(resDoc.document?.text||'')+'</pre></div>';
          }catch(err){if(alive(id)){vmsg.dataset.tone='error';vmsg.textContent=err.message;}}
          return;
        }
        const prevBtn=e.target.closest?.('[data-ws-restore-prev]');
        if(prevBtn){
          const priorVersion=Number(prevBtn.dataset.wsRestorePrev);
          vmsg.dataset.tone='';vmsg.textContent='正在预览恢复 v'+priorVersion+'…';
          try{
            const input={projectId,change:{operation:'restore',id:docId,version:d.version,priorVersion}};
            const plan=await ws.previewPrd(input);
            if(!alive(id))return;
            pendingRestore={input,approval:plan.approval,eventId:activityUuid(),priorVersion};
            vmsg.textContent='';restBox.hidden=false;
            restBox.innerHTML='<strong>预览恢复：将 v'+priorVersion+' 恢复为新版本 v'+(d.version+1)+'</strong><small class="ws-status">恢复后原 v'+d.version+' 及更早历史仍保留可追溯，不改变实验配置与原始数据。</small>'+
              wsDiffHtml(plan.preview?.diff)+'<details><summary>查看恢复后全文</summary><pre class="ws-prompt">'+esc(plan.preview?.body||'')+'</pre></details>'+
              '<div class="ws-row"><button type="button" class="primary" data-ws-restore-confirm>确认恢复为 v'+(d.version+1)+'</button><button type="button" class="outline" data-ws-restore-cancel>取消</button></div>';
          }catch(err){if(alive(id)){vmsg.dataset.tone='error';vmsg.textContent=err.message;}}
          return;
        }
        if(e.target.closest?.('[data-ws-restore-cancel]')){pendingRestore=null;restBox.hidden=true;restBox.replaceChildren();vmsg.textContent='已取消恢复。';return;}
        const cBtn=e.target.closest?.('[data-ws-restore-confirm]');
        if(cBtn&&pendingRestore){
          cBtn.disabled=true;vmsg.dataset.tone='';vmsg.textContent='正在恢复…';
          try{
            const receipt=await ws.applyPrd({...pendingRestore.input,approval:pendingRestore.approval,confirmed:true,eventId:pendingRestore.eventId});
            if(!alive(id))return;
            toast('已从 v'+pendingRestore.priorVersion+' 恢复为 v'+receipt.version);
            await wsReloadAfterApply(row,docId);
          }catch(err){if(alive(id)){cBtn.disabled=false;vmsg.dataset.tone='error';vmsg.textContent=err.message;}}
        }
      });
    }

    async function openQuotes(id,projectScope){
      let ws;
      try{ws=await loadWorkspaceClient();}
      catch(err){if(alive(id))panel.innerHTML='<div class="ws-head"><h3>核对实验引用</h3><button type="button" class="v-link" data-ws-close>收起</button></div><p class="ws-status" data-tone="error">'+esc(err.message)+'</p>';return;}
      if(!alive(id))return;
      const canProjectCheck=typeof ws.checkPrdAnalyses==='function';
      const canDocQuotes=typeof ws.listPrdAnalyses==='function';
      if(!canProjectCheck&&!canDocQuotes){
        panel.innerHTML='<div class="ws-head"><h3>核对实验引用</h3><button type="button" class="v-link" data-ws-close>收起</button></div><p class="ws-status">当前服务端暂不支持实验引用核对接口。</p>';
        return;
      }
      let items=[],pageMeta='',incompletePage=false,pageError='';
      try{
        if(canProjectCheck){
          let pageNum=1,revision,all=[],docsCount=0,total=0,retries=0;
          for(let guard=0;guard<25;guard++){
            try{
              const res=await ws.checkPrdAnalyses(pageNum===1?{projectId}:{projectId,page:pageNum,revision});
              if(!alive(id))return;
              docsCount=res.documents||0;total=res.total||0;revision=res.revision;
              all.push(...(res.items||[]));
              if(!res.next){incompletePage=false;break;}
              pageNum=res.next;
              if(guard===24){incompletePage=true;pageError='分页超过读取上限，仅显示已核对部分。';}
            }catch(err){
              if(err.status===409&&pageNum>1&&retries<2){retries++;pageNum=1;revision=undefined;all=[];continue;}
              if(all.length){incompletePage=true;pageError='分页核对中断（'+err.message+'），以下仅为部分结果，不能视为全量最新。';break;}
              throw err;
            }
          }
          items=projectScope?all:all.filter(x=>x.id===docId);
          pageMeta=(projectScope?'全项目 '+docsCount+' 篇未归档方案共 ':'本篇 ')+items.length+' 处可识别引用'+(projectScope?'':'（全项目共 '+total+' 处）');
        }else{
          const res=await ws.listPrdAnalyses({projectId,id:docId});
          if(!alive(id))return;
          items=(res.items||[]).map(q=>({id:docId,title:d.title,version:res.version||d.version,priorVersion:q.version,state:'changed',
            message:'旧版服务端未提供状态预检，可点击预览核对是否有更新。',dataVersion:q.dataVersion}));
          pageMeta='本篇 '+items.length+' 处引用（V3.2 单篇模式）';
        }
      }catch(err){if(alive(id))panel.innerHTML='<div class="ws-head"><h3>核对实验引用</h3><button type="button" class="v-link" data-ws-close>收起</button></div><p class="ws-status" data-tone="error">'+esc(err.message)+'</p>';return;}
      if(!alive(id))return;
      const counts={changed:0,current:0,waiting:0,manual:0};
      for(const it of items)if(Object.hasOwn(counts,it.state))counts[it.state]++;
      const allCurrent=!incompletePage&&items.length>0&&items.every(it=>it.state==='current');
      const headingText=incompletePage?'未核对完 · 部分结果':allCurrent?'实验引用已是最新':
        !items.length?'暂无可识别实验引用':
        [counts.changed&&'可更新 '+counts.changed,counts.waiting&&'等数据 '+counts.waiting,counts.manual&&'需人工核对 '+counts.manual,counts.current&&'已是最新 '+counts.current].filter(Boolean).join(' · ');
      panel.innerHTML='<div class="ws-head"><h3>'+(projectScope?'项目级核对：':'本篇核对：')+esc(headingText)+'</h3><div class="ws-row">'+
        (canProjectCheck?'<button type="button" class="v-link" data-ws-toggle-scope>'+(projectScope?'仅看本篇':'查看全项目')+'</button>':'')+
        '<button type="button" class="v-link" data-ws-close>收起</button></div></div>'+
        (pageError?'<p class="ws-status" data-tone="error">'+esc(pageError)+'</p>':'')+
        '<small class="ws-status">'+esc(pageMeta)+' · 仅核对已入库观测，不触发外部取数或自动改写。</small>'+
        (items.length?'<div class="ws-list">'+items.map((it,idx)=>{
          const [label,cls]=wsStateLabel(it.state);
          const meta=[it.title||it.id,'v'+it.version,it.line?'第 '+it.line+' 行':'',it.pairedDays!=null?'配对 '+it.pairedDays+' 天':'',it.through?'截至 '+it.through:''].filter(Boolean).join(' · ');
          const gaps=Array.isArray(it.gaps)&&it.gaps.length?' 缺口：'+it.gaps.join('；'):'';
          return '<div class="ws-item"><div class="ws-item-main"><div class="ws-row"><span class="ws-badge '+cls+'">'+esc(label)+'</span><strong>'+esc(meta)+'</strong></div>'+
            '<small>'+esc((it.message||'')+gaps)+(it.state==='current'?'（仅表示数据版本一致，历史结论仍须人工核对）':'')+'</small></div>'+
            (it.state==='changed'&&typeof ws.previewPrd==='function'?'<button type="button" class="outline" data-ws-refresh-idx="'+idx+'">查看前后对照并预览更新</button>':'')+'</div>';
        }).join('')+'</div>':'<p class="ws-status">当前没有识别到带「数据版本」标记的实验引用。</p>')+
        '<div data-ws-refresh-box hidden class="ws-col"></div><span class="ws-status" data-ws-qmsg role="status"></span>';
      const rBox=panel.querySelector('[data-ws-refresh-box]'),qmsg=panel.querySelector('[data-ws-qmsg]');
      let pendingRefresh=null;
      panel.querySelector('[data-ws-toggle-scope]')?.addEventListener('click',()=>void openQuotes(++reqId,!projectScope));
      panel.addEventListener('click',async e=>{
        const rBtn=e.target.closest?.('[data-ws-refresh-idx]');
        if(rBtn){
          const it=items[Number(rBtn.dataset.wsRefreshIdx)];
          if(!it)return;
          qmsg.dataset.tone='';qmsg.textContent='正在读取前后对照并生成更新预览…';
          try{
            let reviewHtml='',reviewKey=it.review?.reviewKey;
            let target={id:it.id,version:it.version,priorVersion:it.priorVersion};
            if(it.review&&typeof ws.reviewPrdAnalysis==='function'){
              const rev=await ws.reviewPrdAnalysis(it.review);
              if(!alive(id))return;
              if(rev?.target){
                target={id:rev.target.id||target.id,version:rev.target.version||target.version,priorVersion:rev.target.priorVersion||target.priorVersion};
                if(rev.target.reviewKey)reviewKey=rev.target.reviewKey;
              }
              const ranges=Array.isArray(rev?.comparison?.ranges)?rev.comparison.ranges:[];
              if(ranges.length){
                reviewHtml='<div class="ws-compare-grid">'+ranges.map(rg=>{
                  const rLabel=rg.range==='exploratory'?'探索范围对照':'默认范围对照';
                  const beforeStr=typeof rg.before==='string'?rg.before:'';
                  const afterStr=typeof rg.after==='string'?rg.after:'';
                  return '<div class="ws-result-box"><strong>'+esc(rLabel)+(rg.changed?' · 有变化':' · 无变化')+'</strong>'+
                    '<small>更新前</small><pre class="ws-prompt">'+esc(beforeStr)+'</pre>'+
                    '<small>更新后</small><pre class="ws-prompt">'+esc(afterStr)+'</pre></div>';
                }).join('')+'</div>';
              }
            }
            const change={operation:'refresh',id:target.id,version:target.version,priorVersion:target.priorVersion,...(reviewKey?{reviewKey}:{})};
            const input={projectId,change};
            const plan=await ws.previewPrd(input);
            if(!alive(id))return;
            pendingRefresh={input,approval:plan.approval,eventId:activityUuid(),targetDoc:target.id};
            qmsg.textContent='';rBox.hidden=false;
            const ev=plan.evidence||{};
            const dvNote=[ev.priorDataVersion&&'原数据版 '+String(ev.priorDataVersion).slice(0,8),ev.dataVersion&&'新数据版 '+String(ev.dataVersion).slice(0,8)].filter(Boolean).join(' → ');
            rBox.innerHTML='<strong>更新引用预览 · '+esc(it.title||target.id)+'（v'+target.version+' → v'+(target.version+1)+'）</strong>'+
              reviewHtml+wsDiffHtml(plan.preview?.diff,dvNote||'保留原分段、版位与排除日口径')+
              (plan.preview?.diff?.truncated?'<details><summary>展开更新后全文</summary><pre class="ws-prompt">'+esc(plan.preview.body||'')+'</pre></details>':'')+
              '<div class="ws-row"><button type="button" class="primary" data-ws-refresh-confirm>确认更新引用</button><button type="button" class="outline" data-ws-refresh-cancel>取消</button></div>';
          }catch(err){if(alive(id)){qmsg.dataset.tone='error';qmsg.textContent=err.message+'（可重试）';}}
          return;
        }
        if(e.target.closest?.('[data-ws-refresh-cancel]')){pendingRefresh=null;rBox.hidden=true;rBox.replaceChildren();qmsg.textContent='已取消更新。';return;}
        const cBtn=e.target.closest?.('[data-ws-refresh-confirm]');
        if(cBtn&&pendingRefresh){
          cBtn.disabled=true;qmsg.dataset.tone='';qmsg.textContent='正在写入更新后的引用…';
          try{
            const receipt=await ws.applyPrd({...pendingRefresh.input,approval:pendingRefresh.approval,confirmed:true,eventId:pendingRefresh.eventId});
            if(!alive(id))return;
            toast('实验引用已更新为 v'+receipt.version);
            await wsReloadAfterApply(row,pendingRefresh.targetDoc);
          }catch(err){
            if(!alive(id))return;
            cBtn.disabled=false;qmsg.dataset.tone='error';
            qmsg.textContent=err.status===409?'文档或数据版本已变化（409），已保留原稿，请重新核对。':err.message;
          }
        }
      });
    }
  }

  function explorerSlot(row){
    if(!canWorkspaceV3(row)||row.state!=='实验中'||!hasLinkedExperiment(row))return '';
    return '<details class="v-card ws-explorer" data-ws-explorer="'+row.id+'"><summary><span>探索实验范围、对话联动与写入方案</span><small class="v-dim">普通 / DID · 对话与表格共享范围 · 周报引用 · 只读不改后台复核</small></summary>'+
      '<div class="ws-explorer-body" data-ws-explorer-body><p class="ws-status">展开后可在对话与表格之间同步排除/恢复日期、对比默认与探索结果，并写入方案或生成周报引用草稿。</p></div></details>';
  }
  function mountExplorer(root,row){
    const box=root.querySelector('[data-ws-explorer="'+row.id+'"]');
    const body=box?.querySelector('[data-ws-explorer-body]');
    if(!box||!body)return;
    const ownerKey=ProjectSpace.userKey(),stage=activeSegment(row),sKey=wsScopeKey(row);
    const placements=trackPlacements(stage);
    const dates=[...new Set((row.sidDaily||[]).map(x=>x.date).filter(Boolean))].sort();
    let initialized=false,reqId=0,lastResult=null,pendingAppend=null,groupOptions=[],prds=[],weeklyDraft=null;
    let analyzing=false,revoked=false,weeklyDraftSeq=0,weeklyRecheckSeq=0;
    const alive=id=>id===reqId&&!revoked&&box.isConnected&&ownerKey===ProjectSpace.userKey();
    function setActionAvailability(){
      const locked=analyzing||!lastResult||revoked;
      for(const el of body.querySelectorAll('[data-we-weekly-btn],[data-we-preview-append]'))el.disabled=locked;
    }
    function clearRevoked(reason){
      revoked=true;analyzing=false;reqId++;weeklyRecheckSeq++;
      lastResult=null;pendingAppend=null;weeklyDraft=null;
      wsSharedScopes.delete(sKey);wsCache=null;
      const resEl=body.querySelector('[data-we-results]'),appEl=body.querySelector('[data-we-append]');
      const wkEl=body.querySelector('[data-we-weekly]'),chatLog=body.querySelector('[data-we-chat-log]');
      const chipsHost=body.querySelector('[data-we-chips]'),msg=body.querySelector('[data-we-msg]');
      if(resEl)resEl.replaceChildren();
      if(appEl){appEl.hidden=true;appEl.replaceChildren();}
      if(wkEl){wkEl.hidden=true;wkEl.replaceChildren();}
      if(chipsHost)chipsHost.replaceChildren();
      if(chatLog)chatLog.textContent='';
      for(const el of body.querySelectorAll('[data-we-chat-send],[data-we-chat-input],[data-we-run],[data-we-reset],[data-we-ex],[data-we-place],[data-we-group]'))el.disabled=true;
      if(msg){msg.dataset.tone='error';msg.textContent=(reason||'无权访问该项目分析')+'（已清理旧结果与操作，请刷新核对权限）';}
    }

    function syncControlsFromSelection(sel){
      if(!sel)return;
      const mEl=body.querySelector('[data-we-method]');
      if(mEl&&sel.method)mEl.value=sel.method;
      const exSet=new Set(sel.excluded||[]);
      for(const cb of body.querySelectorAll('input[data-we-ex]'))cb.checked=exSet.has(cb.value);
      const plSet=new Set(sel.placements||[]);
      for(const cb of body.querySelectorAll('input[data-we-place]'))cb.checked=plSet.has(cb.value);
      const grpSet=new Set(sel.groups||[]);
      for(const cb of body.querySelectorAll('input[data-we-group]'))cb.checked=grpSet.has(cb.value);
      const chipsHost=body.querySelector('[data-we-chips]');
      if(chipsHost){
        const recent=dates.slice(-7);
        chipsHost.innerHTML=recent.map(dt=>exSet.has(dt)?
          '<button type="button" class="ws-chip" data-we-chat-restore="'+esc(dt)+'">恢复 '+esc(dt)+'</button>':
          '<button type="button" class="ws-chip" data-we-chat-exclude="'+esc(dt)+'">排除 '+esc(dt)+'</button>').join('')+
          '<button type="button" class="ws-chip" data-we-weekly-btn>按当前结果写周报</button>';
      }
    }
    function renderForm(){
      body.innerHTML='<div class="ws-chat-bar"><small><strong>对话与表格共享当前分析范围</strong>（仅本人当前页有效，不改动后台复核、其他客户端或模型）</small>'+
        '<div class="ws-row"><input type="text" data-we-chat-input placeholder="输入指令，如：排除 2026-12-25 / 恢复 2026-12-25 / 按当前结果写周报">'+
        '<button type="button" class="outline" data-we-chat-send>执行</button></div>'+
        '<div class="ws-chips" data-we-chips></div><small class="ws-status" data-we-chat-log role="status"></small></div>'+
        '<div class="ws-row">'+
        '<label><small>方法</small><select data-we-method><option value="ordinary">普通实验</option><option value="did">DID 分析</option></select></label>'+
        '<label><small>起始日</small><input type="date" data-we-start></label>'+
        '<label><small>截至日</small><input type="date" data-we-through></label></div>'+
        (placements.length?'<div class="ws-col"><small>流量版位（全不选则按默认全部版位）</small><div class="ws-checks">'+
          placements.map(p=>'<label><input type="checkbox" data-we-place value="'+esc(p)+'"> '+esc(p)+'</label>').join('')+'</div></div>':'')+
        '<div class="ws-col" data-we-groups-wrap hidden><small>比较组（来自服务端 groupOptions）</small><div class="ws-checks" data-we-groups></div></div>'+
        (dates.length?'<div class="ws-col"><small>排除异常日期（勾选或取消勾选会同步对话与表格，仅撤销本次排除）</small><div class="ws-checks">'+
          dates.slice(-14).map(dt=>'<label><input type="checkbox" data-we-ex value="'+esc(dt)+'"> '+esc(dt)+'</label>').join('')+'</div></div>':'')+
        '<div class="ws-row"><button type="button" class="primary" data-we-run>分析当前条件</button><button type="button" class="outline" data-we-reset>恢复默认</button><span class="ws-status" data-we-msg role="status"></span></div>'+
        '<div data-we-results class="ws-col"></div>'+
        '<div data-we-weekly hidden class="ws-weekly-box"></div>'+
        '<div data-we-append hidden class="ws-col"></div>';
    }
    function buildSelection(){
      const base=wsSharedScopes.get(sKey)||{};
      const sel={};
      const method=body.querySelector('[data-we-method]')?.value||base.method;
      if(method)sel.method=method;
      const start=body.querySelector('[data-we-start]')?.value;
      const through=body.querySelector('[data-we-through]')?.value;
      if(start&&through){sel.start=start;sel.through=through;}
      const pl=[...body.querySelectorAll('[data-we-place]:checked')].map(el=>el.value);
      if(pl.length)sel.placements=pl;
      const grp=[...body.querySelectorAll('[data-we-group]:checked')].map(el=>el.value);
      if(grp.length){sel.groups=grp;const armV=groupOptions.find(g=>g.armVersion)?.armVersion;if(armV)sel.armVersion=armV;}
      const ex=[...body.querySelectorAll('[data-we-ex]:checked')].map(el=>el.value);
      if(ex.length)sel.excluded=ex;
      return sel;
    }
    function renderWeeklyDraft(staleNotice=''){
      const hostEl=body.querySelector('[data-we-weekly]');
      if(!hostEl||!weeklyDraft)return;
      hostEl.hidden=false;
      const a=weeklyDraft.analysis||{},cov=a.selectedCoverage||a.coverage||{};
      const days=cov.pairedDays!=null?cov.pairedDays+' 天':'待核对';
      const exList=weeklyDraft.selection?.excluded||[];
      hostEl.innerHTML='<div class="ws-head"><strong>周报引用草稿（锁定当时范围与依据）</strong><button type="button" class="v-link" data-we-weekly-close>收起</button></div>'+
        '<small class="ws-status">范围：第 '+(cov.segment||stage.number)+' 段 · 配对 '+esc(days)+(exList.length?' · 已排除 '+esc(exList.join('、')):' · 默认完整范围')+
        (weeklyDraft.dataVersion?' · 数据版 '+esc(String(weeklyDraft.dataVersion).slice(0,8)):'')+'</small>'+
        (staleNotice?'<p class="ws-status" data-tone="error">'+esc(staleNotice)+'</p>':'')+
        '<pre class="ws-prompt">'+esc(weeklyDraft.markdown||'')+'</pre>'+
        '<label><small>手写补充（上游订正后更新引用时将完整保留此段文字）</small><textarea data-we-weekly-note placeholder="写下你的判断、下一步或给周报的补充说明…">'+esc(weeklyDraft.note||'')+'</textarea></label>'+
        '<div class="ws-row"><button type="button" class="outline" data-we-weekly-recheck>核对上游是否订正</button>'+
        (weeklyDraft.pendingUpdate?'<button type="button" class="primary" data-we-weekly-apply>更新引用并保留手写补充</button>':'')+
        '<button type="button" class="outline" data-we-weekly-copy>复制周报片段</button></div>';
    }
    async function runAnalyze(selection,sourceLabel=''){
      if(revoked)return;
      const id=++reqId,msg=body.querySelector('[data-we-msg]'),resEl=body.querySelector('[data-we-results]'),appEl=body.querySelector('[data-we-append]');
      const chatLog=body.querySelector('[data-we-chat-log]');
      analyzing=true;lastResult=null;pendingAppend=null;
      setActionAvailability();
      msg.dataset.tone='';msg.textContent='正在按已存观测计算…';
      try{
        const ws=await loadWorkspaceClient();
        if(typeof ws.analyzeExperiment!=='function')throw Error('当前服务端暂不支持探索分析接口。');
        const [data,prdList]=await Promise.all([
          ws.analyzeExperiment({projectId:row.id,...(selection&&Object.keys(selection).length?{selection}:{})}),
          typeof ws.listPrds==='function'?ws.listPrds({projectId:row.id}):Promise.resolve({items:[]})
        ]);
        if(!alive(id))return;
        analyzing=false;
        lastResult=data;prds=(prdList.items||[]).filter(p=>!p.archived);
        wsSharedScopes.set(sKey,data.selection||selection||{});
        document.dispatchEvent(new CustomEvent('flowdesk:scope-change',{detail:{projectId:row.id,selection:data.selection}}));
        const a=data.analysis||{};
        if(Array.isArray(a.groupOptions)&&a.groupOptions.length&&!groupOptions.length){
          groupOptions=a.groupOptions;
          const wrap=body.querySelector('[data-we-groups-wrap]'),gHost=body.querySelector('[data-we-groups]');
          wrap.hidden=false;
          gHost.innerHTML=groupOptions.map(g=>'<label><input type="checkbox" data-we-group value="'+esc(g.id)+'"> '+esc(g.label||g.name||g.id)+'</label>').join('');
        }
        syncControlsFromSelection(data.selection||selection||{});
        const cov=a.selectedCoverage||a.coverage||{};
        const exNow=data.selection?.excluded||[];
        msg.textContent='已更新（只读试算，未改动实验配置与后台复核）';
        if(chatLog){
          chatLog.textContent=(sourceLabel?sourceLabel+' → ':'')+'当前共享范围：配对 '+(cov.pairedDays??'—')+' 天'+
            (exNow.length?'（探索性筛选 · 已排除 '+exNow.join('、')+'）':'（默认完整范围）');
        }
        const isExp=a.state==='exploratory';
        resEl.innerHTML='<div class="ws-compare-grid">'+
          wsRenderAnalysisCard(isExp?'默认结果（全量口径）':'当前默认结果',isExp?a.defaultAnalysis:a,groupOptions)+
          (isExp?wsRenderAnalysisCard('探索结果（已应用筛选/排除）',{...a,coverage:a.selectedCoverage},groupOptions):'')+'</div>';
        appEl.hidden=false;
        appEl.innerHTML=prds.length?
          '<div class="ws-row"><select data-we-target aria-label="选择要写入的方案">'+prds.map(p=>'<option value="'+esc(p.id)+'" data-ver="'+p.version+'">'+esc(p.title)+'（v'+p.version+'）</option>').join('')+'</select>'+
          '<button type="button" class="outline" data-we-preview-append>预览写入方案</button></div><div data-we-append-preview hidden class="ws-col"></div>':
          '<small class="ws-status">当前项目还没有未归档的原生方案，请先在「项目文档」新建方案后再写入实验引用。</small>';
        setActionAvailability();
      }catch(err){
        if(!alive(id))return;
        analyzing=false;lastResult=null;pendingAppend=null;
        if(err.status===401||err.status===403){clearRevoked(err.message);return;}
        setActionAvailability();
        msg.dataset.tone='error';msg.textContent=err.message;
      }
    }
    function applyDateToggle(dateStr,exclude,origin){
      if(revoked)return;
      const cur=wsSharedScopes.get(sKey)||buildSelection();
      const prevEx=Array.isArray(cur.excluded)?cur.excluded:[];
      const nextEx=exclude?[...new Set([...prevEx,dateStr])]:prevEx.filter(x=>x!==dateStr);
      const nextSel={...cur};
      if(nextEx.length)nextSel.excluded=nextEx;else delete nextSel.excluded;
      delete nextSel.projectId;delete nextSel.primaryMetric;delete nextSel.segment;delete nextSel.source;
      void runAnalyze(nextSel,origin);
    }
    function handleChatCommand(raw){
      const text=String(raw||'').trim();
      const chatLog=body.querySelector('[data-we-chat-log]');
      if(!text||revoked)return;
      if(/周报/.test(text)){
        if(analyzing){if(chatLog)chatLog.textContent='正在按最新范围试算，请等待试算完成后再生成周报草稿。';return;}
        if(!lastResult){if(chatLog)chatLog.textContent='当前没有有效的试算结果，请先成功试算后再生成周报草稿。';return;}
        weeklyRecheckSeq++;
        weeklyDraft={
          draftId:++weeklyDraftSeq,
          selectionKey:JSON.stringify(lastResult.selection||{}),
          selection:lastResult.selection,
          analysis:lastResult.analysis,
          markdown:lastResult.markdown,
          dataVersion:lastResult.analysis?.dataVersion||'',
          note:weeklyDraft?.note||'',
          pendingUpdate:null
        };
        renderWeeklyDraft();
        if(chatLog)chatLog.textContent='已按当前共享范围生成周报引用草稿（不会改写历史报告）。';
        return;
      }
      const dMatch=/(\d{4}-\d{2}-\d{2})|(\d{1,2})[\/\-月](\d{1,2})/.exec(text);
      let dateStr='';
      if(dMatch?.[1])dateStr=dMatch[1];
      else if(dMatch?.[2]&&dMatch?.[3]){
        const mm=dMatch[2].padStart(2,'0'),dd=dMatch[3].padStart(2,'0');
        dateStr=dates.find(x=>x.endsWith('-'+mm+'-'+dd))||'';
      }
      if(/取消排除|恢复|点回|加回|还原/.test(text)){
        if(dateStr){applyDateToggle(dateStr,false,'对话恢复 '+dateStr);return;}
        void runAnalyze({},'对话恢复默认范围');return;
      }
      if(/排除|去掉|剔除/.test(text)&&dateStr){applyDateToggle(dateStr,true,'对话排除 '+dateStr);return;}
      if(chatLog)chatLog.textContent='可输入「排除 YYYY-MM-DD」「取消排除 / 恢复 YYYY-MM-DD」或「按当前结果写周报」。';
    }
    box.addEventListener('toggle',()=>{
      if(!box.open||initialized)return;
      initialized=true;renderForm();void runAnalyze(wsSharedScopes.get(sKey)||{});
    });
    body.addEventListener('change',e=>{
      const cb=e.target.closest?.('input[data-we-ex]');
      if(cb){applyDateToggle(cb.value,cb.checked,cb.checked?'表格排除 '+cb.value:'表格恢复 '+cb.value);}
    });
    body.addEventListener('input',e=>{
      if(e.target.matches?.('[data-we-weekly-note]')&&weeklyDraft)weeklyDraft.note=e.target.value;
    });
    body.addEventListener('keydown',e=>{
      if(e.key==='Enter'&&e.target.matches?.('[data-we-chat-input]')){e.preventDefault();handleChatCommand(e.target.value);e.target.value='';}
    });
    body.addEventListener('click',async e=>{
      if(revoked)return;
      if(e.target.closest?.('[data-we-chat-send]')){
        const inp=body.querySelector('[data-we-chat-input]');
        handleChatCommand(inp?.value);if(inp)inp.value='';return;
      }
      const exChip=e.target.closest?.('[data-we-chat-exclude]');
      if(exChip){applyDateToggle(exChip.dataset.weChatExclude,true,'对话排除 '+exChip.dataset.weChatExclude);return;}
      const rsChip=e.target.closest?.('[data-we-chat-restore]');
      if(rsChip){applyDateToggle(rsChip.dataset.weChatRestore,false,'对话恢复 '+rsChip.dataset.weChatRestore);return;}
      if(e.target.closest?.('[data-we-weekly-btn]')){handleChatCommand('按当前结果写周报');return;}
      if(e.target.closest?.('[data-we-weekly-close]')){const el=body.querySelector('[data-we-weekly]');if(el)el.hidden=true;return;}
      if(e.target.closest?.('[data-we-weekly-copy]')){
        if(!weeklyDraft)return;
        const full=(weeklyDraft.markdown||'')+(weeklyDraft.note?.trim()?'\n\n补充说明：'+weeklyDraft.note.trim():'');
        try{await navigator.clipboard.writeText(full);toast('已复制周报片段');}catch{toast('当前环境无法访问剪贴板，请手动复制');}
        return;
      }
      if(e.target.closest?.('[data-we-weekly-recheck]')){
        if(!weeklyDraft)return;
        const rcId=++weeklyRecheckSeq;
        const snap={draftId:weeklyDraft.draftId,selectionKey:weeklyDraft.selectionKey,dataVersion:weeklyDraft.dataVersion};
        const matchesDraft=()=>rcId===weeklyRecheckSeq&&!revoked&&box.isConnected&&ownerKey===ProjectSpace.userKey()&&
          weeklyDraft&&weeklyDraft.draftId===snap.draftId&&weeklyDraft.selectionKey===snap.selectionKey&&weeklyDraft.dataVersion===snap.dataVersion;
        try{
          const ws=await loadWorkspaceClient();
          const sel={...(weeklyDraft.selection||{})};
          delete sel.projectId;delete sel.primaryMetric;delete sel.segment;delete sel.source;
          const fresh=await ws.analyzeExperiment({projectId:row.id,selection:sel});
          if(!matchesDraft())return;
          const freshDv=fresh.analysis?.dataVersion||'';
          if(freshDv&&snap.dataVersion&&freshDv!==snap.dataVersion){
            weeklyDraft.pendingUpdate={...fresh,draftId:snap.draftId,selectionKey:snap.selectionKey,baseDataVersion:snap.dataVersion};
            renderWeeklyDraft('上游数据已订正（原数据版 '+String(snap.dataVersion).slice(0,8)+' → 新版 '+String(freshDv).slice(0,8)+'），原草稿与手写补充已保留，请确认是否更新引用。');
          }else{
            weeklyDraft.pendingUpdate=null;
            renderWeeklyDraft('核对完成：当前周报草稿与最新数据版本一致。');
          }
        }catch(err){
          if(err.status===401||err.status===403){clearRevoked(err.message);return;}
          if(matchesDraft())renderWeeklyDraft('核对失败：'+err.message);
        }
        return;
      }
      if(e.target.closest?.('[data-we-weekly-apply]')){
        const u=weeklyDraft?.pendingUpdate;
        if(!weeklyDraft||!u||u.draftId!==weeklyDraft.draftId||u.selectionKey!==weeklyDraft.selectionKey||u.baseDataVersion!==weeklyDraft.dataVersion)return;
        weeklyRecheckSeq++;
        weeklyDraft={...weeklyDraft,selectionKey:JSON.stringify(u.selection||{}),selection:u.selection,analysis:u.analysis,markdown:u.markdown,dataVersion:u.analysis?.dataVersion||'',pendingUpdate:null};
        renderWeeklyDraft('已按最新数据更新周报引用，手写补充已完整保留。');
        return;
      }
      if(e.target.closest?.('[data-we-run]')){void runAnalyze(buildSelection(),'手动筛选');return;}
      if(e.target.closest?.('[data-we-reset]')){
        body.querySelector('[data-we-method]').value='ordinary';
        body.querySelector('[data-we-start]').value='';body.querySelector('[data-we-through]').value='';
        for(const cb of body.querySelectorAll('input[type=checkbox]'))cb.checked=false;
        void runAnalyze({},'恢复默认');return;
      }
      if(e.target.closest?.('[data-we-preview-append]')){
        if(analyzing||!lastResult)return;
        const selEl=body.querySelector('[data-we-target]'),opt=selEl?.selectedOptions?.[0];
        if(!opt)return;
        const targetId=opt.value,targetVer=Number(opt.dataset.ver),msg=body.querySelector('[data-we-msg]'),pBox=body.querySelector('[data-we-append-preview]');
        msg.dataset.tone='';msg.textContent='正在生成写入方案预览…';
        try{
          const ws=await loadWorkspaceClient();
          const input={projectId:row.id,change:{operation:'append',id:targetId,version:targetVer},source:{type:'analysis',selection:lastResult.selection}};
          const quote=await ws.previewPrd(input);
          if(!box.isConnected||ownerKey!==ProjectSpace.userKey()||revoked)return;
          const dvMismatch=Boolean(quote.evidence?.dataVersion&&lastResult.analysis?.dataVersion&&quote.evidence.dataVersion!==lastResult.analysis.dataVersion);
          msg.textContent='';pBox.hidden=false;
          if(dvMismatch){
            pendingAppend=null;
            pBox.innerHTML='<p class="ws-status" data-tone="error">服务端最新数据版本与刚才试算结果不同，已暂停写入。请先重新核对最新数据再预览。</p>'+
              '<div class="ws-row"><button type="button" class="outline" data-we-recheck-before-append>重新核对最新数据</button><button type="button" class="outline" data-we-cancel-append>取消</button></div>';
            return;
          }
          pendingAppend={input,approval:quote.approval,eventId:activityUuid(),targetId};
          pBox.innerHTML='<strong>预览写入方案：'+esc(opt.textContent)+'</strong>'+wsDiffHtml(quote.preview?.diff,'保留原方案备注与本次筛选条件')+
            '<div class="ws-row"><button type="button" class="primary" data-we-confirm-append>确认写入方案</button><button type="button" class="outline" data-we-cancel-append>取消</button></div>';
        }catch(err){
          if(err.status===401||err.status===403){clearRevoked(err.message);return;}
          msg.dataset.tone='error';msg.textContent=err.message;
        }
        return;
      }
      if(e.target.closest?.('[data-we-recheck-before-append]')){
        const pBox=body.querySelector('[data-we-append-preview]');if(pBox){pBox.hidden=true;pBox.replaceChildren();}
        void runAnalyze(buildSelection(),'重新核对最新数据');return;
      }
      if(e.target.closest?.('[data-we-cancel-append]')){
        pendingAppend=null;const pBox=body.querySelector('[data-we-append-preview]');if(pBox){pBox.hidden=true;pBox.replaceChildren();}return;
      }
      const cBtn=e.target.closest?.('[data-we-confirm-append]');
      if(cBtn&&pendingAppend){
        cBtn.disabled=true;const msg=body.querySelector('[data-we-msg]');msg.dataset.tone='';msg.textContent='正在写入方案…';
        try{
          const ws=await loadWorkspaceClient();
          const receipt=await ws.applyPrd({...pendingAppend.input,approval:pendingAppend.approval,confirmed:true,eventId:pendingAppend.eventId});
          if(!box.isConnected||ownerKey!==ProjectSpace.userKey())return;
          toast('已将实验分析写入方案（v'+receipt.version+'）');
          await wsReloadAfterApply(row,pendingAppend.targetId);
        }catch(err){cBtn.disabled=false;msg.dataset.tone='error';msg.textContent=err.message;}
      }
    });
  }
  return {recent,render,mount,analyze,reviewDraft,capture,recall,latestReport,docs,assistantDraft,inputDraft,cardSnapshot,readSnapshot,readOverviewRun,matchesRun,fromRun,resetWorkspace,explorerSlot,mountExplorer,sharedSelection,renderAnalysisCard:wsRenderAnalysisCard};
})();

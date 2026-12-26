'use strict';
// Pure, read-only signals. Derive them again from the visible revision instead
// of maintaining a shadow project status or sending any data to a model.
globalThis.ProjectFocus=(()=>{
  const label={reviewReady:'实验复核',decisionReview:'决定复核',state:'状态核对',conflict:'决定核对',blocker:'阻塞',action:'待办线索',proposal:'变更建议',intake:'待收录',reconcile:'跟进核对',due:'到期跟进',source:'出处变化',review:'假设复核',analysis:'实验分析'};
  const order=Object.keys(label);
  const stamp=value=>ProjectDocs.mark(value);
  const time=v=>Date.parse(v)||0;
  const date=v=>time(v)?new Date(time(v)+8*3600000).toISOString().slice(0,10):'';
  const clip=(s,max=86)=>String(s||'').length>max?String(s).slice(0,max)+'…':String(s||'');
  const current=(item,stage)=>!item.segment||item.segment===stage?.number;
  const parts=list=>list.filter(Boolean).join(' · ');
  // A cheap, deliberately broad prefilter shared with SQLite. The phrase
  // check below only chooses candidates. FlowMemory.statusHint is authoritative.
  const statusTerms=[...new Set(['暂停','开始实验','启动实验','进入实验阶段','开始开发','进入开发阶段',
    '开工','结束','恢复','重启',...(globalThis.FlowProjectStates||[])])];
  const statusLimit=32;
  function cleared(text){
    return /^(?:今天|目前|确认|决定)?(?:需求|项目|实验)(?:已经|已|正式)?(?:恢复(?:了|推进|运行|开发)?|重启(?:了)?|取消暂停|不再暂停)(?:$|[。，,； ])/u.test(text.trim())&&
      !/[?？]|计划|可能|假设|如果|待确认|听说|预计/.test(text);
  }
  const latest=list=>list.slice().sort((a,b)=>time(b.updated)-time(a.updated))[0];
  // Compare the recorded measurement definition, not the project version.
  // A new title, more results or a reordered group must not reset the watch.
  // Keep only a change marker in a note. No SID, traffic or observations are
  // copied from the project. This marker never authorizes a write.
  const watchFields=['analysisMetric','primaryMetric','unit','experimentId','sidStart','launchDate','expStart','expEnd',
    'expStartMode','priorSwitchDays','experimentArms','sid','placements','trackingPlacements','mergeTrackingPlacements','didWindows'];
  function watchKey(row){
    const list=a=>Array.isArray(a)?a:[];
    const sorted=a=>[...new Set(list(a).map(String))].sort();
    const arms=list(row.experimentArms).map(a=>[a?.role,sorted(String(a?.sid||'').split(/[,，、]/).map(s=>s.trim())),String(a?.share??'')])
      .map(a=>JSON.stringify(a)).sort();
    const did=list(row.didWindows).map(d=>[d?.experimentId,d?.metric,d?.unit,d?.start,d?.baselineEnd,d?.baselineScope,
      d?.intervention,d?.endMode,d?.endMode==='segment'?null:d?.end,sorted(d?.placements)]);
    return ProjectDocs.mark([row.analysisMetric||'',row.primaryMetric||'',row.unit||'',row.experimentId||'',
      row.sidStart||'',row.launchDate||'',row.expStart||'',row.expEnd||'',row.expStartMode==='inherit',sorted(row.priorSwitchDays),
      arms.length?arms:row.sid||'',sorted(row.trackingPlacements??row.placements),!!row.mergeTrackingPlacements,did]);
  }
  // Only a fully consumed sentence can start an automatic watch. Recognizing
  // a number somewhere in a request is never permission to ignore the rest.
  const complete=/(?:当前段|本段|实验|完整日|配对|分天|各版位|所有版位|这批|当天的|的)*数据(?:都|全部|完全|都已)?(?:齐全|补齐|出齐|到齐|完整|齐了)/;
  function countDays(s){
    if(/^[1-9]\d{0,2}$/.test(s))return Number(s);
    const digits='一二三四五六七八九';
    const digit=x=>x==='两'?2:digits.indexOf(x)+1;
    if(/^[一二两三四五六七八九]$/.test(s))return digit(s);
    const tens=/^([一二三四五六七八九]?)十([一二三四五六七八九]?)$/.exec(s);
    return tens?10*(tens[1]?digit(tens[1]):1)+(tens[2]?digit(tens[2]):0):0;
  }
  const normalized=text=>String(text||'').normalize('NFKC').replace(/\s/g,'');
  const declines=text=>/(?:别|无需|不用|不再|不必|不需要|不需|不要|不想|取消|停止|关闭|不)(?:再|给我|自动|发|发送|设置)*(?:提醒|通知)|(?:不用|无需|不必|不要|不再|不用再|别|无需再)等/.test(normalized(text));
  const duration=/[0-9零〇一二两三四五六七八九十百]+个?(?:完整|有效|配对|自然|工作|日历)*(?:日|天)/;
  const fullClause=new RegExp('^'+complete.source+'(?:后)?$');
  const dayClause=/^(?:当前段|本段|实验期|实验|主指标|配对|数据)*(干预后|生效后)?(?:累计)?(?:够|满|至少|达到|攒够|收齐)?([0-9一二两三四五六七八九十]+)个?(?:完整|有效|配对|自然)*(?:日|天)(?:的?数据)?(?:齐全|齐了|补齐|出齐|到齐|以上)?(?:之后|后|时)?$/;
  const prerequisite={lead_dedup:'有效线索去重',developer:'研发确认',consecutive:'连续天数',alternative:'“或”条件',unknown:'其他前提'};
  function waitRule(text){
    let t=normalized(text);
    if(declines(t))return null;
    const exact=complete.test(t);
    if(!exact&&!(duration.test(t)&&(/(?:等|待|累计|满|至少|达到)/.test(t)&&
      /(?:复核|回看|再看|复查|再查|检查|复盘|提醒|再评估|验证|通知)/.test(t)||
      /(?:等|待)(?:干预后|生效后|本段|当前段|实验期)?(?:够|满|累计|达到)/.test(t))))return null;
    // A separate hypothesis is background, never skip a qualifying clause.
    const lead=/^((?:我?怀疑|假设)[^,。;!]+)[,。;!](?=等|待)/.exec(t);
    if(lead&&!/等|待|必须|确认|通过|核实|去重|且|或|前|后|签字|审批|如果|达标|连续|[<>=%]/.test(lead[1]))
      t=t.slice(lead[0].length);
    const body=t.replace(/[。!]+$/,'').replace(/[,;]?(?:再|才|就)?(?:请)?(?:提醒我?|通知我?)?(?:再)?(?:复核|回看|看|复查|查|检查|复盘|评估|验证)?(?:一次)?$/,'')
      .replace(/^(?:等到|等待|等候|等|待)/,'');
    const blockers=new Set();
    const pieces=body.split(/[,;]?(?:并且|而且|且|并|和|同时)|[,;]/);
    let days,postOnly=false,allDays=false;
    for(const piece of pieces){
      if(fullClause.test(piece)){allDays=true;continue;}
      if(/^有效线索去重(?:核查|检查|校验)?通过(?:后)?$/.test(piece)){blockers.add('lead_dedup');continue;}
      if(/^研发(?:人员|团队)?确认(?:后)?$/.test(piece)){blockers.add('developer');continue;}
      const match=dayClause.exec(piece);
      const n=match&&countDays(match[2]);
      if(n&&n<=365&&!days&&/(?:完整|配对|有效|本段|当前段|干预后|实验期|数据|生效后|等够|等满|攒够)/.test(t)){
        days=n;postOnly=!!match[1];continue;
      }
      if(/连续/.test(piece))blockers.add('consecutive');
      else if(/或/.test(piece))blockers.add('alternative');
      else blockers.add('unknown');
    }
    if(!days&&!allDays&&!blockers.size)blockers.add('unknown');
    const rule=days?{days,postOnly}:{};
    return blockers.size?{...rule,manual:true,conditions:[...blockers]}:rule;
  }
  // Preserve an explicit negative or a qualified wait when splitting a
  // decision, even when the days are not suitable for an automatic watch.
  function reviewClause(text){
    const t=normalized(text);
    if(!/^(?:等|待|本段|干预后|生效后|当前段|实验期|累计|满|至少|达到)/.test(t))return false;
    const rule=waitRule(t);
    return duration.test(t)?declines(t)||!!rule:!!rule?.manual;
  }
  // Older captures sometimes split “等研发确认，干预后满三天...” at
  // the comma. A qualifier in the linked decision still constrains the action.
  const needsContext=text=>declines(text)||/(?:等|待|直到|必须|仍需|只有|需要)(?!级)/.test(normalized(text));
  const canVerify=rule=>!!rule?.days&&rule.conditions?.length===1&&rule.conditions[0]==='lead_dedup';
  const waits=text=>!!waitRule(text);
  // A person who specified a time condition gets that watch only. Never
  // reinterpret an ambiguous time constraint as permission to notify early.
  const analysisWatch=parts=>parts.some(p=>p.kind==='decision')&&!parts.some(p=>declines(p.text)||waits(p.text));
  function waitHint(rule,check=false){
    const minimum=rule?.days?'本段'+(rule.postOnly?'干预后':'')+'满 '+rule.days+' 个完整日':'';
    if(check&&canVerify(rule))return minimum+'且主指标配对齐全，且有效线索去重核查通过后提醒一次';
    if(rule?.manual){
      const pending=(rule.conditions||[]).map(k=>prerequisite[k]).filter(Boolean).join('、');
      return parts([minimum,(pending?pending+'待核实':'等待条件')+'，需人工核对，不自动提醒']);
    }
    return minimum?minimum+'且主指标配对齐全后再提醒':'等本段完整日配对齐全后再提醒复核';
  }
  // Counts come from the same metric and the same comparisons as the overview.
  // Never sum across arms. In a DID, pre days cannot make up missing post days.
  function pairedDays(pairs,metric,method){
    if(!pairs?.length)return null;
    const values=pairs.map(pair=>{
      const v=pair.metricDays?.[metric]||pair;
      return method==='did'?v.post:v.n;
    });
    return values.every(n=>Number.isSafeInteger(n)&&n>=0)?Math.min(...values):null;
  }
  // This projection is shared by the report, the read-only tool and the
  // background check. It never includes arm identifiers (which may be SIDs).
  function reviewSnapshot({row,stage,run,method,metric,source}){
    const core=globalThis.FlowExperimentCore, did=method==='did';
    const b=core.limits(stage,method), window=did?core.window(stage):null;
    const eligible=b&&core.inspect(b,b.start,b.through,[]);
    const overview=run?.overview, pairs=(did?overview?.didPairs:overview?.pairs)||[];
    const gaps=[],missing=(code,text,sample)=>gaps.push({code,text:sample?text+'（如 '+sample+'）':text,...(sample?{sample}:{})});
    const hints=overview?.gapExamples?.did===did?overview.gapExamples:{};
    const late=b&&b.through===overview?.last&&core.usable(b.through,b)&&
      run?.placements?.find(p=>p.status==='pending'||p.status==='no_data');
    const example=hints.experiment||(late?[b.through,late.placement,late.status==='pending'?'待产出':'无成对数据'].join(' · '):'');
    const expected={pre:eligible?.pre??0,post:eligible?.post??0};
    const failedPlaces=(run?.placements||[]).filter(p=>p.failed).map(p=>p.placement);
    const places=core.placements(stage);
    const failed=!!failedPlaces.length||!!run?.error;
    const key=w=>w&&[w.start,w.intervention,w.end,w.baselineEnd].filter(Boolean).join('/');
    if(!b||eligible.error)missing('NO_WINDOW',eligible?.error||'当前分段还没有可统计的完整日');
    if(!run||!overview){if(!failed)missing('NO_RESULT','还没有当前配置的取数结果');}
    else if(run.segment!==stage.number||did&&key(window)!==key(run.did))
      missing('STALE_SCOPE','分段或 DID 日期与当前配置不一致');
    if(failed)missing('READ_FAILED',failedPlaces.length?failedPlaces.join('、')+' 刷新失败，旧值仅供核对':'本次取数失败');
    if(overview?.omittedDays?.some(date=>b&&core.usable(date,b)))
      missing('INCOMPLETE_PLACEMENTS','存在缺失版位或组别不一致的日期',hints.baseline||example);
    const arms=run?.arms||[],count=role=>arms.filter(a=>a.role===role).length;
    const required=Math.max(1,count('control')*count('treatment'));
    const identities=new Set(pairs.map(p=>JSON.stringify([p.control,p.treatment])));
    const groups=role=>new Set(arms.filter(a=>a.role===role).map(a=>a.id));
    const controls=groups('control'),treatments=groups('treatment');
    const groupGap=required!==pairs.length||identities.size!==pairs.length||required>1&&
      pairs.some(p=>!p.split||!controls.has(p.control)||!treatments.has(p.treatment));
    if(groupGap&&required>1)missing('MISSING_GROUPS','需要所有对照组和实验组分别具备可比较数据',hints.baseline||example);
    if(identities.size!==pairs.length)missing('MIXED_GROUPS','同一比较包含多种统计口径');
    const comparisons=pairs.map((p,i)=>{
      const days=p.metricDays?.[metric]||p;
      const value=did?p.values[metric]:null;
      const measured=(did?[value?.effect,value?.reference]:[core.metric(p.a,metric),core.metric(p.b,metric)]).every(Number.isFinite);
      return {index:i+1,pre:did?days.pre:0,post:did?days.post:days.n,
        first:days.first||null,last:days.last||null,measured};
    });
    const completeGroups=!groupGap&&comparisons.length>0;
    const min=pairedDays(pairs,metric,method);
    const post=completeGroups?min??0:0,pre=did&&completeGroups?Math.min(...comparisons.map(p=>p.pre)):0;
    if(did&&(pre!==expected.pre||!pre||comparisons.some(p=>p.pre!==expected.pre)))
      missing('BASELINE_GAP','DID 基线期主指标配对不完整',hints.baseline);
    if(!post||post!==expected.post||comparisons.some(p=>p.post!==expected.post))
      missing('PAIR_GAP',(did?'干预后':'本段')+'主指标配对日不完整',example);
    if(comparisons.some(p=>!p.measured)||pairs.some(p=>p.metricDays?.[metric]))
      missing('METRIC_GAP','存在缺失主指标或分母无效的日期');
    const states=pairs.map(p=>p.flow?.review?.state);
    const allocation=states.includes('suspect')?'suspect':states.length&&states.every(s=>s==='clear')?'clear':'unknown';
    const affected=core.placementRiskLabel(pairs.flatMap(p=>p.flow?.review?.places||[]));
    const risk=allocation==='suspect'?'疑似分流异常'+(affected?'（'+affected+'）':'')+'，请核对入组依据，不能据此放量':
      allocation==='unknown'?'缺少完整的实际入组证据，暂不能判断分流是否正常':'分流检查未发现异常，仍需人工判断';
    // A legacy external preview may not carry a source marker. Only compare
    // known markers. The service always pins its registered source explicitly.
    const watchSource=source==='workspace'?source:run?.watchSource;
    return {segment:stage.number,source,watchSource,method,analysisMetric:metric,places,watchKey:watchKey(row),
      versions:run?.configVersion?[run.configVersion]:[],aggregation:run?.aggregation||null,
      period:b?{start:b.start,through:b.through,excluded:b.blocked,...(did?{baselineEnd:b.preEnd,intervention:b.cut}:{})}:null,
      expected,comparisons,required,baselineDays:pre,pairedDays:post,
      pairedThrough:completeGroups?comparisons.map(p=>p.last).sort()[0]||null:null,
      comparable:!!completeGroups&&comparisons.every(p=>p.measured),incomplete:!!gaps.length,
      failed,failedPlaces,gaps,allocation,risk};
  }
  function definitionChanged(note,snapshot){
    return !!(note.watchKey&&note.watchKey.replace(/^check:/,'')!==snapshot.watchKey||
      note.watchMetric&&snapshot.analysisMetric&&note.watchMetric!==snapshot.analysisMetric||
      note.watchSource&&snapshot.watchSource&&note.watchSource!==snapshot.watchSource);
  }
  function condition(note,segment,snapshot){
    const rule=note.rule??(note.wait===false?null:waitRule(note.text)??(note.wait?{}:null));
    if(!rule||!segment||note.segment!==segment||note.watchSilent)return;
    if(snapshot&&definitionChanged(note,snapshot))
      return {message:'实验口径已变，原复核条件已暂停，请核对后重新记录'};
    if(rule.manual){
      // Day counts are context here. They never substitute for a missing
      // prerequisite or prove consecutive calendar days.
      const proof=snapshot?.segment===segment&&!snapshot.failed?snapshot:null;
      const did=proof?.method==='did',count=proof?.pairedDays;
      const amount=rule.days&&Number.isSafeInteger(count)&&(!rule.postOnly||did);
      const progress=amount?(did?'干预后':'本段')+'已配对 '+count+'/'+rule.days+' 天':'';
      const baseline=did&&proof.expected?.pre?'DID 基线 '+proof.baselineDays+'/'+proof.expected.pre+' 天':'';
      const pending=note.watchCheck&&canVerify(rule)?'有效线索去重待核实，以后台最新核对为准':
        waitHint(amount?{...rule,days:undefined}:rule);
      const issue=rule.postOnly&&proof&&!did?'普通实验无法核对干预后天数':snapshot?.gaps?.[0]?.text;
      return {message:parts([progress,baseline,issue,pending])};
    }
    const current=snapshot?.segment===segment&&!snapshot.failed&&snapshot.pairedThrough&&
      (snapshot.comparable??(snapshot.overviewKey&&snapshot.lines?.length));
    const paired=current?snapshot.pairedDays:null;
    const did=snapshot?.method==='did',unit=did||rule.postOnly?'干预后':'本段';
    if(rule.postOnly&&current&&!did)return {message:'当前为普通实验，无法核对干预后的完整日'};
    const full=!!current&&snapshot.incomplete===false;
    if(!rule.days)return {met:full,...(!full&&snapshot?.gaps?.length?{message:snapshot.gaps[0].text}:{})};
    if(!current&&snapshot?.gaps?.length)return {message:snapshot.gaps[0].text};
    if(!Number.isSafeInteger(paired)||paired<0)return {message:unit+'需满 '+rule.days+' 天，暂无法核对主指标配对天数'};
    const progress=unit+'已配对 '+paired+(paired<=rule.days?'/'+rule.days+' 天':' 天（约定 '+rule.days+' 天）');
    if(!full){
      const gap=snapshot?.gaps?.find(g=>g.code!=='PAIR_GAP');
      if(!gap&&paired<rule.days&&snapshot?.gaps?.length)
        return {message:progress+'，还差 '+(rule.days-paired)+' 天，已有完整日仍缺配对数据'+(snapshot.gaps[0].sample?'（如 '+snapshot.gaps[0].sample+'）':'')};
      return {message:progress+'，'+(gap?.text||snapshot?.gaps?.[0]?.text||'仍需等本段主指标配对齐全')};
    }
    if(paired<rule.days)return {message:progress+'，还差 '+(rule.days-paired)+' 天'};
    return {met:true,days:rule.days,message:unit+'已配对 '+paired+' 天，达到 '+rule.days+' 天的复核条件'};
  }
  const reviewReason=(segment,check)=>'第 '+segment+' 段'+
    (check.message?.replace(/^本段/,'')||'已到的完整自然日均有主指标配对数据');
  function pendingChecks(row,segment,notes,snapshot,work,all=false){
    if(row.state!=='实验中'||row.archived||row.visibility==='private')return [];
    const pending=[];
    for(const n of notes){
      if(!n.mine||n.personal||n.state!=='open'||!['hypothesis','action'].includes(n.kind))continue;
      if(n.kind==='action'&&hasFollowup(n,work))continue;
      const status=condition(n,segment,snapshot);
      if(!status)continue;
      const message=status.message||(status.met?'当前完整日已配对齐全，请复核':'还需核对本段主指标配对覆盖');
      if(all||status.message&&!status.met)pending.push({note:n,message});
    }
    return pending;
  }
  function compare(a,b){
    return order.indexOf(a.kind)-order.indexOf(b.kind)||String(a.date||'').localeCompare(b.date||'')||a.row.id-b.row.id;
  }
  // The batch view and the single-project view deliberately use the same
  // compact projection. Send only brief excerpts, not author IDs or histories.
  function compact(n){
    const rule=!n.watchSilent&&['hypothesis','action'].includes(n.kind)?waitRule(n.text):null;
    return {id:n.id,kind:n.kind,version:n.version,seq:n.seq,state:n.state,segment:n.segment||null,at:n.at,
      mine:!!n.mine,personal:!!n.personal,doc:n.doc||null,source:FlowMemory.sourceName(n),
      ...(n.origin?.kind==='document'?{extract:FlowExtract.ref(n)}:{}),
      text:clip(n.text,120),...(n.watchCheck?{watchCheck:true}:{}),...(n.watchSilent||declines(n.text)?{declined:true}:{}),hint:FlowMemory.statusHint(n,''),wait:!!rule,...(rule?{rule,...(n.watchKey?{watchKey:n.watchKey,watchMetric:n.watchMetric,watchSource:n.watchSource}:{})}:{})};
  }
  // A resolved note and an open task are two separate facts. Never match
  // them by similar wording, or nag again once someone updated the task.
  const reviewed=n=>!!n&&!n.personal&&(n.kind==='blocker'&&n.state==='resolved'||
    n.kind==='hypothesis'&&['supported','refuted'].includes(n.state));
  const awaiting=(n,f)=>!!f&&reviewed(n)&&f.sourceMemory?.id===n.id&&f.sourceMemory.version<n.version&&
    ['待跟进','跟进中'].includes(f.status)&&!!time(f.updatedAt)&&time(f.updatedAt)<=time(n.at);
  function projectNotes(notes,{segment,personal,pending=[],linkedOnly=false}={}){
    const filtered=notes.filter(n=>n.state==='open'&&(['blocker','action'].includes(n.kind)||n.mine)&&
      (personal===undefined||!!n.personal===personal)).sort((a,b)=>b.seq-a.seq);
    const items=[];
    let limited=false,recovery;
    // A recent unrelated progress entry must not evict a status check.
    // A clear recovery cancels older hints without guessing the new state.
    const candidates=filtered.filter(n=>(n.kind==='progress'||n.kind==='decision')&&!n.origin&&
      (!n.segment||segment===undefined||n.segment===segment)&&statusTerms.some(w=>n.text.includes(w)));
    for(const n of candidates.slice(0,statusLimit)){
      if(cleared(n.text)){recovery=compact(n);break;}
      const status=FlowMemory.statusHint(n,'');
      if(status){items.push(compact(n));break;}
    }
    if(candidates.length>statusLimit)limited=true;
    // Include the two opposing statements together, without letting a
    // teammate's decision become a candidate to update the project status.
    const decisions=notes.filter(n=>n.kind==='decision'&&n.state==='open'&&
      (personal===undefined||!!n.personal===personal)&&(!n.segment||segment===undefined||n.segment===segment))
      .sort((a,b)=>b.seq-a.seq);
    const pairs=globalThis.ProjectSense?.conflicts(decisions,segment??decisions[0]?.segment,personal??!!decisions[0]?.personal);
    for(const n of pairs?.[0]||[]){
      const summary=items.find(item=>item.id===n.id)||{...compact(n),hint:''};
      summary.position=ProjectSense.position(n.text);
      if(!items.includes(summary))items.push(summary);
    }
    const actions=filtered.filter(n=>n.kind==='action'&&(!n.segment||segment===undefined||n.segment===segment));
    if(actions.length>8)limited=true;
    for(const n of actions.slice(0,8))items.push(compact(n));
    for(const kind of ['progress','decision','hypothesis','blocker']){
      const group=filtered.filter(n=>n.kind===kind&&!items.some(i=>i.id===n.id)&&(kind==='blocker'||kind==='hypothesis'||n.origin?.kind==='document'));
      const room=8-Number(items[0]?.kind===kind);
      if(group.length>room)limited=true;
      for(const n of group.slice(0,room))items.push(compact(n));
    }
    // For a task already in the workspace only the thread and review state
    // are needed here. Do not redistribute the resolution or hypothesis.
    if(!personal&&(linkedOnly||pending.length)){
      const closed=notes.filter(n=>reviewed(n)&&(linkedOnly||pending.some(f=>awaiting(n,f)))).sort((a,b)=>b.seq-a.seq);
      if(closed.length>8)limited=true;
      for(const {id,kind,state,version,at} of closed.slice(0,8))items.push({id,kind,state,version,at,personal:false});
    }
    return {items,limited,...(recovery?{recovery}:{})};
  }
  function statusLog(row){
    return (row.logs||[]).reduce((last,l)=>/(?:^|；)状态由「|^确认需求状态/.test(l.text)&&
      time(l.at)>time(last?.at)?l:last,null);
  }
  function statusChange(row,item,stage){
    if(!item||!current(item,stage)||!item.mine||item.personal!==(row.visibility==='private')||
      item.state!=='open'||!['progress','decision'].includes(item.kind))return '';
    const hint=item.hint??FlowMemory.statusHint(item,'');
    if(!hint||hint===row.state||!time(item.at))return '';
    return time(statusLog(row)?.at)>=time(item.at)?'':hint;
  }
  function statusMatches(row,stage,items,reference){
    const latest=items.find(n=>n.hint);
    return !!latest&&latest.id===reference.id&&latest.version===reference.version&&
      !!reference.status&&statusChange(row,latest,stage)===reference.status;
  }
  function hasFollowup(note,work){
    return work?.recorded?.some(f=>f.feedback?.sourceMemory?.id===note.id)||work?.completed?.some(f=>f.sourceMemory?.id===note.id);
  }
  function detect({row,stage,work,notes=[],docs=[],snapshot,topic,canSuggest=false,today}){
    if(row.archived||row.state==='已结束')return [];
    const list=[];
    const push=(kind,revision,props)=>{
      const id=stamp([row.id,row.created,kind,revision]);
      list.push({id,kind,row,label:parts([label[kind],props.note?.source]),...props});
    };
    const open=notes.filter(n=>n.state==='open'&&n.personal===(row.visibility==='private')).sort((a,b)=>b.seq-a.seq);
    const newest=open.find(n=>['progress','decision'].includes(n.kind)&&current(n,stage)&&n.hint);
    const desired=canSuggest&&statusChange(row,newest,stage);
    if(desired&&!topic?.status)push('state',[newest.id,newest.version,row.state,desired],{note:newest,desired,
      title:'手记提到「'+desired+'」，项目仍为「'+row.state+'」',
      reason:'你的记录「'+clip(newest.text)+'」。确认建议后才更新工作台。',action:'核对状态'});
    if(topic&&row.visibility!=='private'){
      const incoming=topic.observations;
      if(incoming?.count)push('intake',[incoming.latest,incoming.count,incoming.changed],{
        title:incoming.count+' 条项目线索待核对',action:'核对线索',
        reason:parts([incoming.changed&&incoming.changed+' 条收到后项目有变更','尚未收录，不参与项目简报与结论。'])});
      const labels=[topic.status&&'需求状态',topic.groups&&'实验分组或流量',topic.schedule&&'研发排期'].filter(Boolean);
      const count=topic.status+topic.groups+topic.schedule;
      if(count)push('proposal',[topic.newest,topic.updates,topic.stale,topic.status,topic.groups,topic.schedule],{
        title:labels.join('、')+' · '+count+' 条待确认',action:'核对建议',
        reason:parts([topic.stale&&topic.stale+' 条对应的需求已更新，需重新核对','建议尚未生效。收起提醒不会忽略原建议。'])});
    }
    const followUps=work?.recorded||[];
    const scope=typeof hasLinkedExperiment==='function'&&!hasLinkedExperiment(row)?null:stage?.number;
    const disputed=globalThis.ProjectSense?.conflicts(open,scope,row.visibility==='private',docs)?.[0];
    if(disputed){
      const [note,other]=disputed;
      push('conflict',[note.id,note.version,other.id,other.version],{note,other,
        title:'放量决定方向相反，请核对',action:'核对决定',brief:'暂不写入同步稿',
        reason:'「'+clip(note.text,64)+'」与「'+clip(other.text,64)+'」。请核对适用范围，更正或撤回已失效的决定。'});
    }
    for(const note of open.filter(n=>n.kind==='action'&&current(n,stage))){
      if(hasFollowup(note,work)||note.watchSilent||note.declined||declines(note.text))continue;
      const check=condition(note,stage?.number,snapshot);
      if(check&&(!check.met||row.state!=='实验中'||!note.mine||note.personal))continue;
      if(check?.met){
        push('action',[note.id,note.version],{note,snapshot,title:'可复核 · '+clip(note.text,52),
          action:'核对实验',brief:check.message||'本段主指标配对齐全',reason:reviewReason(stage.number,check)+'。请核对实验表现，后续决定由你确认。'});
        continue;
      }
      push('action',[note.id,note.version],{note,title:clip(note.text,64),action:note.personal?'查看记录':'转为跟进',
        reason:note.personal?'仅自己可见，未指派。':'来自项目手记，尚未指派。请核对人名和日期。'});
    }
    for(const note of open.filter(n=>n.kind==='blocker')){
      if(followUps.some(f=>f.feedback?.sourceMemory?.id===note.id))continue;
      const follow=!note.personal&&row.visibility!=='private';
      const done=follow&&(work?.completed||[]).filter(f=>f.demandId===row.id&&f.status==='已处理'&&f.sourceMemory?.id===note.id)
        .sort((a,b)=>time(b.updatedAt)-time(a.updatedAt))[0];
      if(done){
        const stale=done.sourceMemory.version!==note.version;
        push('blocker',[note.id,note.version,done.id,done.updatedAt],{note,done,stale,
          title:clip(note.text,52),brief:stale?'跟进后手记已更新':'跟进已处理，请核对阻塞',
          action:stale||!note.mine?'查看跟进':'核对解决情况',
          reason:parts([date(done.updatedAt),'关联跟进已处理',stale?'关联的是较早版本，请核对最新手记':'原阻塞仍未标记解决'])});
        continue;
      }
      push('blocker',[note.id,note.version],{note,title:clip(note.text,64),action:follow?'记录跟进':'查看记录',
        reason:parts([note.segment&&'第 '+note.segment+' 段',current(note,stage)?'':'记录时的分段已结束',date(note.at),'尚未标记解决'])});
    }
    const checks=new Set();
    if(row.visibility!=='private'){
      const closed=new Map(notes.filter(reviewed).map(n=>[n.id,n]));
      for(const item of followUps){
        const task=item.feedback,note=closed.get(task?.sourceMemory?.id);
        if(!note||task?.demandId!==row.id||checks.has(task.id)||!awaiting(note,task))continue;
        checks.add(task.id);
        const caption=note.kind==='blocker'?'阻塞已解决':'假设已复核';
        const stale=task.sourceMemory.version+1!==note.version;
        push('reconcile',[task.id,task.updatedAt,note.id,note.version],{note,work:item,stale,date:item.date,
          title:clip(task.text,60),brief:caption+'，跟进仍为「'+task.status+'」',action:'核对跟进',
          reason:parts([date(note.at),caption,task.dueDate&&'跟进日期 '+task.dueDate,
            stale?'跟进关联了早期版本，请先核对手记变化':'请核对这项工作是否也已完成'])});
        if(checks.size===8)break;
      }
    }
    if(work?.lead?.date&&work.lead.date<=today&&!checks.has(work.lead.feedback?.id)){
      const item=work.lead,record=item.feedback||item.ref;
      push('due',[item.label,item.date,item.text,record?.id,record?.updatedAt||record?.at],{work:item,date:item.date,
        title:clip(item.text||item.label,64),action:record?'更新跟进':'查看安排',
        reason:parts([item.label,item.date,item.date===today?'今天到期':'已逾期'])});
    }
    const segment=stage?.number;
    const changed=new Set();
    for(const note of open.filter(n=>n.mine&&n.kind!=='blocker'&&n.extract)){
      const source=FlowExtract.change(note,docs);
      if(!source?.reason)continue;
      changed.add(note.id);
      push('source',[note.id,note.version,note.doc.id,source.doc?'changed':'unavailable'],{
        note,doc:source.doc,title:clip(note.text,64),action:'核对原文',
        reason:parts(['摘录自 v'+note.doc.version,source.doc&&'「'+clip(source.doc.title,48)+'」',source.reason,
          '已保存内容不会自动修改。'])});
    }
    const analyses=docs.filter(d=>!d.archived&&d.kind==='实验分析'&&d.basis?.segment===segment);
    const observing=!!(row.state==='实验中'&&row.visibility!=='private'&&snapshot?.overviewKey&&
      snapshot.segment===segment&&snapshot.pairedThrough&&snapshot.lines?.length&&!snapshot.failed);
    const matching=observing&&latest(analyses.filter(d=>d.basis.scope==='overview'&&d.basis.key===snapshot.overviewKey));
    for(const note of open.filter(n=>n.kind==='hypothesis'&&n.mine)){
      if(changed.has(note.id)||note.watchSilent||note.declined||declines(note.text))continue;
      if(note.wait??waits(note.text)){
        const check=condition(note,segment,snapshot);
        if(!observing||!check?.met)continue;
        // A handled threshold stays handled as subsequent dates arrive.
        const revision=check.days?[segment,snapshot.method,snapshot.source,snapshot.analysisMetric,snapshot.versions,check.days]:snapshot.overviewKey;
        push('review',[note.id,note.version,revision],{note,doc:matching||undefined,snapshot,
          title:clip(note.text,64),action:'复核假设',...(check.message?{brief:check.message}:{}),
          reason:reviewReason(segment,check)+'。请核对实验，不代表假设已获支持。'});
        continue;
      }
      const linked=!note.extract&&note.doc&&docs.find(d=>d.id===note.doc.id&&!d.archived&&d.version>note.doc.version);
      const related=note.segment&&note.segment===segment&&matching&&time(matching.updated)>time(note.at)&&
        matching.id!==note.doc?.id&&matching;
      const doc=linked||related;
      if(!doc)continue;
      push('review',[note.id,note.version,doc.id,doc.version],{note,doc,title:clip(note.text,64),action:'复核假设',
        reason:(linked?'关联文档从 v'+note.doc.version+' 更新至 v'+doc.version:'第 '+segment+' 段有新分析'+(snapshot.incomplete?'（配对未齐）':''))+
          '「'+clip(doc.title,48)+'」。是否相关、能否支持该想法，需要你判断。'});
    }
    if(observing&&!matching&&!stage.conclusion?.trim()&&!stage.collected&&!stage.experimentDecisions?.length){
      const prior=latest(analyses.filter(d=>d.basis.scope==='overview'&&d.basis.source===snapshot.source&&
        d.basis.method===snapshot.method&&d.basis.metric===snapshot.analysisMetric));
      const cutoff=snapshot.pairedThrough;
      const title=prior?(cutoff>prior.basis.last?'实验有了新的配对日':'实验概览与上次分析有变化'):
        snapshot.incomplete?'已有部分配对数据，可先写分析':'本段已有配对数据，可写分析';
      const cover=[...new Set((snapshot.coverage||[]).map(s=>s.split(' · ').slice(1).join(' · ')))];
      const source=snapshot.source==='external'?'外部取数':'工作区数据';
      const coverage=cover.length===1&&cover[0]?cover[0]:'最近配对日 '+cutoff;
      const method=snapshot.method==='did'?'DID':'普通实验';
      push('analysis',snapshot.overviewKey,{snapshot,doc:prior,title,action:prior?'按新数据起草':'写分析',
        brief:parts(['第 '+segment+' 段',method,coverage]),reason:parts([source,'第 '+segment+' 段',method,coverage,
          snapshot.incomplete?'配对覆盖不全，需核对缺口':'',prior?'原分析会保留':'尚未关联本次概览的分析文档'])});
    }
    return list.sort(compare);
  }
  // Acknowledgements are personal and tied to an exact item revision. Storage
  // contains opaque display keys and dates, never project text, SID or results.
  function dispositions(saved,today){
    const out=new Map();
    if(Array.isArray(saved))for(const item of saved.slice(-500)){
      if(item&&typeof item.id==='string'&&/^[a-z0-9-]{3,32}$/.test(item.id)&&
          (item.until==='skip'||/^\d{4}-\d\d-\d\d$/.test(item.until)&&item.until>today))out.set(item.id,item.until);
    }
    return out;
  }
  function reply(items,{single,muted,warning,limited}){
    const pending=items.filter(t=>!muted.has(t.id));
    const unique=new Set(),seenMetrics=new Set();
    const lines=[];
    for(const t of pending){
      if(!single&&unique.has(t.row.id))continue;
      unique.add(t.row.id);
      if(lines.length>=4)continue;
      const kind=t.kind;
      const source=!single?{type:'project',id:t.row.id}:t.note?{type:'memory',id:t.note.id,version:t.note.version}:kind==='intake'?{type:'intake'}:
        {type:kind==='proposal'?'inbox':kind==='analysis'?'experiments':'follow'};
      const title=single?t.label:'AD-'+t.row.id+' · '+clip(t.row.title,32)+' · '+t.label;
      const values=single&&!seenMetrics.has(t.snapshot?.overviewKey)&&t.snapshot?.readings?.slice(0,3).map(v=>v.group+' '+v.formatted);
      if(values?.length)seenMetrics.add(t.snapshot.overviewKey);
      const detail=kind==='proposal'?'待确认，尚未生效':t.reason;
      lines.push({title,source,pending:kind==='proposal',text:[t.title,single||kind==='due'?detail:t.brief,
        values?.length?parts([t.snapshot.metricLabel,t.snapshot.method==='did'?'DID':'普通实验',...values]):''].filter(Boolean).join('\n')});
    }
    const hidden=items.length-pending.length;
    const notice=parts([!lines.length&&(warning?'暂未找到其他提醒':'当前核对范围内没有待处理提醒'),
      pending.length>lines.length&&(single?'还有 '+(pending.length-lines.length)+' 条未展开':'每个项目先列一项，共 '+unique.size+' 个项目'),
      hidden&&hidden+' 条已收起',limited,warning,'仅供核对，不会改动项目']);
    return {title:single?'本项目需要关注':'共享项目需要关注',lines,notice,privateOnly:true,focus:true};
  }
  return {label,detect,compare,projectNotes,awaiting,statusChange,statusMatches,statusLog,statusTerms,statusLimit,dispositions,waits,waitRule,waitHint,declines,reviewClause,needsContext,canVerify,analysisWatch,watchKey,watchFields,pairedDays,reviewSnapshot,definitionChanged,condition,pendingChecks,reply};
})();

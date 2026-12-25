'use strict';
// A local draft for the person doing the handoff. No model, IM client, PRD
// fetch or extra project store. Each line keeps its own original reference.
globalThis.ProjectUpdate=(()=>{
  function request(input){
    const q=String(input||'').trim().replace(/\s+/g,'').replace(/[?？。！!]+$/,'');
    if(!q||q.length>70)return false;
    // Explicit writing requests only. A statement about a real group or a
    // future plan is project input, not an instruction to prepare a message.
    const stem=q.replace(/^(?:麻烦|请)?(?:帮我|给我)?(?:整理|写|生成|起草|拟|准备|做)(?:一下|一份|一版|一个|一条|一段|个|段)?/,'');
    const subject=/^(?:本|当前|这个|该)?(?:项目|需求)的?/;
    const topic=stem.replace(subject,'');
    if(/^(?:进度|进展|近况)?(?:群|如流)?同步稿$/.test(topic))return true;
    if(stem===q)return false;
    const core=topic.replace(/^(?:(?:适合|可以|能)?发(?:到|给)?(?:工作|项目|如流)?群(?:里|聊)?的?|群里?用的?)/,'')
      .replace(/[，,]?(?:方便|适合|可以)?发(?:到|给)?(?:工作|项目|如流)?群里?$/,'');
    if(core!==topic)return /^(?:进展|进度|近况|更新|简报|消息|文案|同步稿|进度更新|进展同步)$/.test(core.replace(subject,''));
    return /^(?:同步文案|进度同步|进展同步|同步消息)$/.test(topic);
  }
  const clean=value=>String(value??'').replace(/\s+/g,' ').trim();
  const day=v=>globalThis.FlowStory?.time(v).slice(0,10)||String(v||'').slice(0,10);
  const join=xs=>xs.filter(Boolean).join(' · ');
  // Never cut a long sentence at a point that could change its meaning.
  // This is a conservative omission heuristic, not a promise of redaction.
  const omit=s=>!s||s.length>240||/(?:https?:\/\/|www\.|\bSID\b|@(?:所有人|全体成员|all))/i.test(s);
  function build({row,owner,records,stages=[],docs=[],feedback=[],sample=false,partial=false}){
    if(row.visibility==='private'||row.archived)return {title:'暂不提供同步稿',lines:[],privateOnly:true,
      notice:'仅支持可见的共享项目。'};
    const segment=stages.at(-1)?.number,lines=[],reasons=new Set();
    const scope=r=>{
      const number=r.item?.segment||r.source?.segment;
      return !number||number===segment;
    };
    const selected=new Set(),notes=new Map(),tasks=new Map(feedback.filter(f=>f.demandId===row.id).map(f=>[f.id,f]));
    const include=(r,label,value)=>{
      const text=clean(value);
      if(omit(text)){reasons.add('过长或含链接、SID 等的条目已略过');return false;}
      if(selected.has(text))return false;
      selected.add(text);
      lines.push({...r,title:label,text});
      return true;
    };
    const status=join([clean(row.state),segment&&'第 '+segment+' 段',!omit(clean(owner))&&clean(owner)]);
    const name=clean(row.title);
    lines.push({group:'status',title:'工作台登记',text:(sample?'【模拟】':'')+(omit(name)?'AD-'+row.id:name)+'｜'+status,
      source:{type:'overview'}});
    const candidates=[];
    for(const r of records){
      if(r.group!=='note')continue;
      const n=r.item;
      if(!n||n.personal||n.state==='withdrawn'||n.replacedBy||notes.has(n.id))continue;
      notes.set(n.id,n);
      if(FlowMemory.question(n.text)||/[?？]$/.test(n.text)){reasons.add('未把提问写成进展');continue;}
      if(n.kind==='hypothesis'||FlowMemory.generated(n)||n.origin?.kind==='system'){
        reasons.add('未引用假设、AI 推断或系统摘要');continue;
      }
      if(!scope(r)||r.warning){reasons.add('历史分段或出处变化的手记未带入');continue;}
      if(n.state!=='open'&&n.state!=='resolved')continue;
      const mentioned=FlowMemory.statusHint({...n,origin:undefined},'');
      if(mentioned&&mentioned!==row.state){reasons.add('手记提到的状态与登记不同，已留待核对');continue;}
      // A late import or correction of an older statement must not move it
      // ahead of a newer one. Resolving or reopening is a new event.
      const at=n.state==='resolved'?n.verificationOrigin?.at||n.at:
        n.op==='reopen'?n.at:FlowStory.noteDate(n)||n.at;
      candidates.push({...r,at});
    }
    const newest=(a,b)=>(Date.parse(b.at)||0)-(Date.parse(a.at)||0);
    candidates.sort(newest);
    const latest=(list,caption)=>{
      const r=list[0];
      if(!r)return;
      const n=r.item;
      const resolved=n?.state==='resolved';
      const from=resolved?n.verificationOrigin:n?.origin;
      const adjusted=from?.edited||n?.op==='correct';
      const origin=from?.kind==='message'?(adjusted?'群消息整理':resolved?'已收录群回复':'已收录群消息'):
        from?.kind==='document'?(adjusted?'文档整理':'文档摘录'):n?'手记':'实验登记';
      const label=resolved?'已解决':caption,stamp=day(r.at);
      const value=resolved?n.result||'原阻塞「'+n.text+'」已标为解决，未补充说明。':n?.text||r.text;
      include({...r,lineLabel:label,lineOrigin:origin,lineDate:stamp},join([label,origin,stamp]),value);
    };
    latest(candidates.filter(r=>r.item.kind==='progress'||r.item.state==='resolved'),'进展');
    const conflict=globalThis.ProjectSense?.conflicts(candidates.map(r=>r.item),segment)?.length;
    if(conflict)reasons.add('本段放量决定有分歧，已暂时省略决定，请先核对');
    else latest([...candidates.filter(r=>r.item.kind==='decision'),
      ...records.filter(r=>r.decision&&r.group==='experiment'&&scope(r))]
      .sort(newest),'决定');
    const blockers=candidates.filter(r=>r.item.kind==='blocker'&&r.item.state==='open');
    latest(blockers,'阻塞');
    if(blockers.length>1)reasons.add('阻塞只列最近一条');
    let count=0;
    for(const r of records){
      if(r.group!=='next'||r.plan||!scope(r))continue;
      if(count>=2){reasons.add('跟进只列前两项');break;}
      let basis;
      if(r.source.task==='feedback'){
        const f=tasks.get(r.source.id);
        if(!f||f.status==='已处理')continue;
        if(f.sourceMemory){
          const n=notes.get(f.sourceMemory.id);
          if(!n||n.version!==f.sourceMemory.version||!candidates.some(x=>x.item===n&&n.state==='open')){
            reasons.add('部分跟进需先核对原手记');continue;
          }
          basis={id:n.id,version:n.version};
        }
        if(f.sourceDoc&&!docs.some(d=>d.id===f.sourceDoc.id&&!d.archived&&d.version===f.sourceDoc.version&&
            !ProjectDocs.generated(d)&&!ProjectDocs.citesNotes(d.body))){
          reasons.add('部分跟进需先核对原文档');continue;
        }
      }
      if(include(basis?{...r,basis}:r,'待跟进',r.text))count++;
    }
    const plan=records.find(r=>r.group==='next'&&r.plan);
    if(plan)include(plan,'近期排期',plan.text);
    if(partial)reasons.add('只核对了最近一页及每类最近未关闭的手记');
    return {title:'项目进展同步稿',update:true,lines,
      notice:[...reasons,'可编辑后复制，未发送到群聊。'].join('。')};
  }
  function text({lines}){
    const parts=[];
    const same=(r,t)=>r.lineDate&&r.lineDate===t?.lineDate&&r.lineOrigin===t.lineOrigin;
    lines.forEach((r,i)=>{
      if(r.group==='status')return parts.push(r.text);
      if(same(r,lines[i-1])||same(r,lines[i+1])){
        if(!same(r,lines[i-1]))parts.push(r.lineDate+' '+r.lineOrigin);
        parts.push(r.lineLabel+'　'+r.text);
      }else parts.push(r.title+'　'+r.text);
    });
    return parts.join('\n');
  }
  // Only approved labels and the measured values leave this formatter.
  // In particular, workspace group descriptions and raw reference quotes
  // can contain SID lists. Never copy those fields into a team message.
  function pairLabel(run,pair,ids){
    const name=role=>{
      const arms=run.arms.filter(a=>a.role===role);
      const label=role==='control'?'对照组':'实验组';
      if(!pair.split&&arms.length>1)return label+'合并（'+arms.length+' 组）';
      const i=pair.split?arms.findIndex(a=>a.id===pair[role]):0;
      const raw=clean(arms[i]?.name);
      if(!omit(raw)&&raw.length<=38&&arms.filter(a=>clean(a.name)===raw).length===1&&
         !ids.some(s=>s===raw||s.length>=4&&raw.includes(s)))return raw;
      return label+(arms.length>1&&i>=0?' '+(i+1):'');
    };
    return name('treatment')+' 对比 '+name('control');
  }
  function ordinaryChange(run,pair,key,reading){
    const flow=reportReview.assess(run,pair);
    const a=overviewValue(pair.a,key),b=overviewValue(pair.b,key);
    const scale=reportReview.change(flow,key,a,b);
    const unit=({cost:' 元',cpa:' 元',ctr:'%',cvr:'%'})[key]||' 次';
    const raw=a===0?'对照为零，实验 '+groupNumber(b,unit,false,key)+'，不计算涨幅':reading.formatted;
    const adjusted=scale!==null&&flow.scale!==1&&!flow.review?.block?reportReview.name(flow)+' '+summaryPercent(scale):'';
    return join([raw,adjusted,reportReview.stateLabel(flow)]);
  }
  function measurement({snapshot:s,stage,run,groups,days,bounds:b}){
    if(!groups.length||s.segment!==stage.number||!b.start||!b.through||b.start>b.through)return;
    const did=s.method==='did',key=s.analysisMetric;
    const ids=knownArms(stage).flatMap(a=>(a.sid||'').split(/[,，、]/).map(t=>t.trim()).filter(Boolean));
    const pairs=did?run.overview.didPairs:run.overview.pairs;
    const basis=run.aggregation==='source_group_mean'?'源端组均值':run.aggregation==='source_group_sum'?'源端组总量':'';
    const scope=run.overview.places>1?'全部 '+run.overview.places+' 个版位':'全部版位';
    const range=(start,end)=>start===end?start:start+' 至 '+end;
    const dates=did?join(['空转 '+range(b.start,b.preEnd),'生效 '+b.cut,'观察至 '+b.through]):'观察 '+range(b.start,b.through);
    const absolute=s.readings.some(r=>r.absolute);
    const method=did?absolute?'DID 净变化（标 % 为相对值）':'DID 相对净变化':'普通实验 · 原值变化';
    const sample=typeof demoMode!=='undefined'&&demoMode?'【模拟】':'';
    const lines=[sample+join(['第 '+s.segment+' 段',s.source==='external'?'外部取数':'工作区数据',basis,scope]),
      dates,join([s.metricLabel,method])];
    const common=new Set(days).size===1;
    const sameEnd=common&&new Set(groups.map(g=>g.date)).size===1;
    const through=g=>g.date&&g.date<b.through?'配对至 '+g.date:'';
    if(common)lines.push(join([days[0],sameEnd&&through(groups[0])]));
    if(s.failed)lines.push('部分版位刷新失败，含上次结果。');
    if(s.incomplete)lines.push('配对覆盖未齐，仅供复核。');
    if(!did&&stage.expStartMode==='inherit'&&b.start<(stage.start||stage.sidStart))
      lines.push('含沿用区间，按本段分组重算，不与上段相加。');
    const comparisons=[];
    for(const [i,g] of groups.entries()){
      const pair=pairs.find(p=>JSON.stringify([!!p.split,p.control,p.treatment])===g.pairKey);
      const reading=s.readings[i];
      if(!pair||!reading||!days[i])return;
      const value=did?reading.formatted+(reading.absolute?'（推算值非正，不计算涨幅）':''):
        ordinaryChange(run,pair,key,reading);
      const name=pairLabel(run,pair,ids);
      const line=name+'　'+join([value,!common&&days[i],!sameEnd&&through(g)]);
      comparisons.push({name,line,amount:reading.formatted,tone:reading.direction,absolute:reading.absolute,
        coverage:days[i],key:ProjectDocs.mark(g.pairKey)});
      lines.push(line);
    }
    const body=lines.join('\n');
    // Exclude fetch time and new request IDs: re-reading the same committed
    // evidence is allowed. Changes in configuration or coverage need review.
    const scopeKey=ProjectDocs.mark([s.segment,s.source,s.versions,key,s.method,b.start,b.preEnd,b.cut,
      run.aggregation,[...(s.places||[])].sort(),knownArms(stage).map(a=>[a.role,a.sid,a.share]).sort()]);
    return {body,at:s.time,scopeKey,comparisons,stamp:JSON.stringify([scopeKey,s.overviewKey,body])};
  }
  function differences(previous,next){
    if(!previous||previous.scopeKey!==next.scopeKey)return {label:'配置或比较口径已变化，请单独核对新结果。',rows:[]};
    const rows=[];
    let coverage=false,changed=previous.comparisons.length!==next.comparisons.length;
    for(const row of next.comparisons){
      const old=previous.comparisons.find(r=>r.key===row.key&&r.name===row.name);
      if(!old||row.absolute!==old.absolute||[row.amount,old.amount].includes('—')){changed=true;continue;}
      if(old.coverage!==row.coverage)coverage=true;
      if(old.amount!==row.amount)rows.push({...row,before:old.amount});
    }
    const label=join([coverage&&'配对覆盖有变化',changed&&'部分组不可直接对比']);
    return {rows,label:label||(rows.length?'主指标有变化':'概览已更新，请核对取数状态与口径')};
  }
  return {request,build,text,measurement,differences};
})();

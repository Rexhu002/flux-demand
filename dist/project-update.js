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
    latest([...candidates.filter(r=>r.item.kind==='decision'),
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
  return {request,build,text};
})();

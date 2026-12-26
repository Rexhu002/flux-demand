'use strict';
// Read only when requested. A previous project's choice is evidence of that
// choice, not a prediction, a proposed change or a result for this project.
globalThis.FlowLessons=(()=>{
  const limit=16,join=values=>values.filter(Boolean).join(' · '),stamp=v=>Date.parse(v)||0;
  const norm=s=>String(s||'').trim().toLowerCase();
  function topic(input){
    const q=norm(input),quote=/[「“"『]([^」”"』\n]{2,50})[」”"』]/.exec(q);
    if(quote)return quote[1].trim();
    // Keep a literal topic when asking about a particular obstacle. A generic
    // lookup must not filter out the examples it is intended to discover.
    const marker=/(?:遇到过?|碰到过?|处理过?|讨论过?|分析过|验证过|解决过?|关于|有过)([^，。？?！、\n]{2,42})/.exec(q);
    if(!marker)return '';
    const text=marker[1].split(/(?:的?(?:情况|历史|类似|项目|需求|实验|问题|现象)|怎么|如何|为什么|怎么办|是否)/)[0]
      .replace(/^(?:一次|当时的|关于|这种|了|的)/,'').replace(/(?:的|过|了|吗|呢|么)+$/,'').trim();
    if(text.length<2||/^(?:哪些?|什么|几个|这个|类似|这种|相关|这类|其他|结果|当时|之前)/.test(text))return '';
    return text;
  }
  function requested(input){
    if(/(?:未获支持|不支持|未被支持|没有得到支持|未通过|被否定|被推翻|证伪|反例)/.test(input))return 'refuted';
    if(/(?:有证据支持|得到支持|已证实|已验证有效)/.test(input))return 'supported';
    if(/(?:怎么处理|如何处理|如何解决|怎么解决|已解决的阻塞|已解决的卡点)/.test(input))return 'resolved';
    return '';
  }
  const matches=(term,...parts)=>!term||parts.some(p=>norm(p).includes(term));
  function select(row,candidates,input,previous=[]){
    const term=topic(input);
    if(row.visibility==='private')return {list:[],term,total:0};
    const byId=new Map(candidates.map(c=>[c.row.id,c]));
    // Explicit predecessors remain candidates across category, primary
    // metric and placement changes. Similarity never creates a relationship.
    const linked=new Map();
    for(const {id,depth} of previous){
      const source=byId.get(Number(id))?.row;
      if(!source||source.visibility==='private'||source.id===row.id)continue;
      linked.set(source.id,{group:'history',source:{type:'project',id:source.id},title:'AD-'+source.id+' · '+source.title,
        weight:100-Math.min(32,depth),why:depth===1?'直接承接':'上溯 '+depth+' 期',at:source.updated});
    }
    const explicit=/上期|上一期|历期|承接|前几期/.test(input);
    const similar=explicit?[]:FlowEvidence.analogous(row,candidates,{limit:candidates.length,includeActive:true});
    const ranked=[...linked.values(),...similar.filter(n=>!linked.has(n.source.id))];
    const list=ranked.map(hit=>{
      const c=byId.get(hit.source.id),other=c.row;
      const known=matches(term,other.title,other.demandSummary,other.desc,...c.stages.filter(s=>!s.deleted).map(s=>s.conclusion));
      const past=other.archived||other.state==='已结束'||c.stages.some(s=>!s.deleted&&(s.closed||s.experimentDecisions?.length));
      return {...c,hit,weight:hit.weight+Number(past)+Number(!!term&&known)*10};
    }).sort((a,b)=>b.weight-a.weight||stamp(b.row.updated)-stamp(a.row.updated)||a.row.id-b.row.id);
    return {list:list.slice(0,limit),term,total:list.length,want:requested(input),...(explicit?{explicit:true}:{})};
  }
  function recall(selected,received,docsOf=()=>[]){
    const {list,term,total,want}=selected;
    const index=new Map(received.map(p=>[p.demand,p])),found=[],empty=[];
    let limited=false,checked=0;
    for(const c of list){
      const {row,stages,hit}=c;
      const page=index.get(row.id);
      if(!page||row.visibility==='private')continue;
      checked++;
      limited||=page.limited;
      const candidates=[];
      function add({body,label,at,segment,note,detail,category,relevance=0}){
        if(want&&want!==category||!matches(term,body,row.title))return;
        const stage=stages.find(s=>s.number===segment);
        if(stage?.deleted)return;
        const origin={type:'project',id:row.id,segment,...(note?{memory:note.id,version:note.version}:{})};
        candidates.push({group:'history',category,at,source:origin,weight:relevance,
          head:join([row.title,row.archived?'已归档':row.state==='已结束'?'已结束':'']),why:hit.why,label,body,detail,
          title:join([hit.title,segment&&'第 '+segment+' 段',row.archived?'已归档':row.state==='已结束'?'已结束':'']),
          text:[join([hit.why,label]),body,detail].filter(Boolean).join('\n')});
      }
      for(const s of stages){
        if(s.deleted)continue;
        if(String(s.conclusion||'').trim())add({label:'人工结论',category:'conclusion',relevance:4,segment:s.number,
          at:s.conclusionChangeAt||s.collected||s.closedAt||row.updated,body:FlowEvidence.clip(s.conclusion,200)});
        for(const d of s.experimentDecisions||[])if(d.outcome)add({label:'实验决策',category:'decision',segment:s.number,
          relevance:2,at:d.at,body:FlowEvidence.clip(join([d.outcome,d.reason]),200)});
      }
      let docs;
      for(const n of page.items){
        const check=n.kind==='hypothesis',blocked=n.kind==='blocker';
        if(n.personal||!(check&&['supported','refuted'].includes(n.state)||blocked&&n.state==='resolved'||
          n.kind==='decision'&&n.state==='open'))continue;
        const status=FlowMemory.stateName(n);
        const label=join([n.evidenceUnavailable?'原分析来源当前不可核验':n.evidencePending?'原依据已变，待复核':'',check?'假设 · '+status:blocked?'阻塞 · '+status:'人工决定',n.source]);
        const body=[n.text,n.reason&&'调整原因 · '+n.reason,
          check||blocked?(n.result?(check?'复核记录 · ':'处理记录 · ')+n.result:'未补充'+(check?'复核依据':'处理办法')):''].filter(Boolean).join('\n');
        const flags=FlowMemory.review(n,docs||=docsOf(row));
        add({label,category:n.state==='open'?'decision':n.state,at:n.at,segment:n.segment,note:n,body,
          relevance:(check?4:blocked?3:2)-(flags.length?3:0),
          detail:join([n.basis&&'引用时 · '+n.basis,flags.length?'请回查出处 · '+join(flags):''])});
      }
      if(!candidates.length&&!term&&!want&&(row.state==='已结束'||row.archived||stages.some(s=>s.closed&&!s.deleted)))
        empty.push({...hit,head:row.title,body:'暂无符合条件的结论、决定或复核记录',text:hit.why+'\n暂无符合条件的结论、决定或复核记录'});
      const seen=new Set();
      candidates.sort((a,b)=>b.weight-a.weight||stamp(b.at)-stamp(a.at));
      for(const item of candidates){
        if(seen.has(item.category))continue;
        seen.add(item.category);found.push(item);
      }
    }
    // Diversify the first page. Include a review in each direction when both
    // exist, then prefer a different project before further details.
    const lines=[],ids=new Set();
    const use=item=>{if(item&&!lines.includes(item)&&lines.length<4){lines.push(item);ids.add(item.source.id);}};
    if(found.some(i=>i.category==='supported')&&found.some(i=>i.category==='refuted')){
      use(found.find(i=>i.category==='refuted'));use(found.find(i=>i.category==='supported'));
    }
    for(const x of found)if(!ids.has(x.source.id))use(x);
    for(const x of found)use(x);
    if(!lines.length&&empty.length)use(empty[0]);
    const range=checked?'已核对 '+checked+' 个共享项目':'';
    const criteria=join([term,want&&FlowMemory.states[want]]);
    const notice=[!lines.length?(total?(criteria?'已核对的摘录里没有找到「'+criteria+'」':'暂无符合条件的历史记录'):
      selected.explicit?'没有可查阅的上期项目':'没有同版位或同类同主指标的共享项目'):'',
      [range,total>limit?'仅查看最相关的 '+limit+' 个':'',list.length>checked?'部分项目有变动，已跳过，请刷新后重试':'',
        limited?'每类复核结果只取最近两条':'',found.length>lines.length?'仅列 '+lines.length+' 条':''].filter(Boolean).join(' · '),
      lines.length?'只回查历史记录，未合并实验数据':''].filter(Boolean).join('。')+'。';
    const subject=selected.explicit?'上期项目':'类似项目';
    return {title:criteria?subject+' · '+criteria:subject+'的决定与复核',lines,privateOnly:true,lessons:true,notice};
  }
  function path(s){
    if(s.memory)return ProjectSpace.path({id:s.id},'memory',s.memory,s.version);
    return s.segment?ProjectStory.path({id:s.id},{segment:s.segment,kind:'decision'}):ProjectSpace.path({id:s.id});
  }
  function display(reply,cite){
    const groups=new Map();
    for(const item of reply.lines){
      const id=item.source.id;
      if(!groups.has(id))groups.set(id,[]);
      groups.get(id).push(item);
    }
    return '<div class="vl-groups">'+[...groups].map(([id,items])=>{
      const first=items[0];
      return '<section class="vl-project"><header><b>'+esc(first.head)+'</b><span>AD-'+esc(id)+'</span></header>'+
        '<div class="vl-why">'+esc(first.why)+'</div>'+
        items.map(item=>{
          const s=item.source;
          const date=FlowStory.time(item.at).slice(0,10);
          const ref=s.memory?'手记 v'+s.version:s.segment?'分段记录':'原项目';
          const when=join([s.segment&&'第 '+s.segment+' 段',date]);
          return '<div class="vl-entry"><div class="vl-type"><b>'+esc(item.label||'记录')+'</b>'+
            cite(s,ref)+'</div><p>'+esc(item.body)+'</p>'+
            (item.detail?'<div class="vl-detail">'+esc(item.detail)+'</div>':'')+
            (when?'<div class="vl-when">'+esc(when)+'</div>':'')+'</div>';
        }).join('')+'</section>';
    }).join('')+'</div>';
  }
  return {select,recall,path,topic,display};
})();

'use strict';
// V2 documents travel with their demand through authorization, revision checks and backups.
globalThis.ProjectDocs=(()=>{
  const kinds=['方案','会议纪要','实验分析','笔记'];
  const maxBody=30000;
  const lengthWarning=body=>body.length>maxBody?'已保留 '+body.length+' 个字符，超过文档上限 3 万。请拆分或精简后再保存。':'';
  const validKey=id=>typeof id==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(id);
  // Local change detector, never an authorization key or a proof of authorship.
  // Avoid storing a second copy of the source results, notes, SID or selection.
  function mark(value){
    const text=typeof value==='string'?value:JSON.stringify(value);
    let a=2166136261,b=5381;
    for(let i=0;i<text.length;i++){
      const n=text.charCodeAt(i);
      a=Math.imul(a^n,16777619);b=Math.imul(b,33)^n;
    }
    return [text.length.toString(36),(a>>>0).toString(36),(b>>>0).toString(36)].join('-');
  }
  const date=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&
    new Date(s).toISOString().slice(0,10)===s;
  // The browser editor and closed-page review must recognize the same
  // observation. Preserve the original document key across upgrades.
  function stable(value){
    return JSON.stringify(value,(_key,v)=>v&&typeof v==='object'&&!Array.isArray(v)
      ?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
  }
  function overviewKey(stage,run,method,source,metric,b){
    const core=globalThis.FlowExperimentCore;
    const pairs=method==='did'?run.overview.didPairs:run.overview.pairs.map(({metricDays,...pair})=>pair);
    return mark(stable([stage.number,method,source,metric,
      [...core.placements(stage)].sort(),run.configVersion?[run.configVersion]:[],b.start,b.cut,b.preEnd,run.aggregation,
      core.knownArms(stage).map(a=>[a.role,a.sid,a.share]).sort(),pairs.map(stable).sort()]));
  }
  function validBasis(b){
    return b&&typeof b==='object'&&!Array.isArray(b)&&
      Object.keys(b).every(k=>['segment','source','scope','method','metric','start','through','last','key','size','mark'].includes(k))&&
      Number.isSafeInteger(b.segment)&&b.segment>0&&['external','workspace'].includes(b.source)&&
      ['overview','selection'].includes(b.scope)&&['ordinary','did'].includes(b.method)&&
      ['imp','click','deep','cost','ctr','cvr','cpa'].includes(b.metric)&&date(b.start)&&date(b.through)&&b.through>=b.start&&
      (b.last===''||date(b.last)&&b.last>=b.start&&b.last<=b.through)&&
      [b.key,b.mark].every(s=>typeof s==='string'&&/^[a-z0-9]{1,7}-[a-z0-9]{1,7}-[a-z0-9]{1,7}$/.test(s))&&
      Number.isSafeInteger(b.size)&&b.size>0&&b.size<=30000;
  }
  function basis(ref,block){
    if(!ref?.lines?.length||!ref.period||!block)return;
    const b={segment:ref.segment,source:ref.source,method:ref.method,metric:ref.analysisMetric||'cost',
      scope:ref.overviewKey?'overview':'selection',start:ref.period.start,through:ref.period.through,
      last:ref.pairedThrough||'',key:ref.overviewKey||mark([ref.lines,ref.period,ref.places,ref.versions]),
      mark:mark(block),size:block.length};
    if(validBasis(b))return b;
  }
  // The block can move when the author edits the text around it. If the
  // numbers were edited by hand, never imply that the source is still exact.
  function retained(b,body){
    if(!validBasis(b)||typeof body!=='string'||body.length<b.size)return;
    const start=body.indexOf('## 实验数据\n');
    if(start<0)return;
    const pos=start+'## 实验数据\n'.length;
    if(mark(body.slice(pos,pos+b.size))===b.mark&&(body.length===pos+b.size||body[pos+b.size]==='\n'))return b;
  }
  function validate(docs){
    if(docs===undefined)return;
    if(!Array.isArray(docs)||docs.length>30)throw Error('每个项目最多保存 30 篇文档');
    const ids=new Set();
    function check(v,root){
      const allowed=['title','body','kind','updated','version','assistant','basis',...(root?['id','previous','archived']:[])];
      if(!v||v.assistant!==undefined&&!['local','company'].includes(v.assistant)||Object.keys(v).some(k=>!allowed.includes(k))||
         typeof v.title!=='string'||!v.title.trim()||v.title.length>100||typeof v.body!=='string'||v.body.length>maxBody||
         !kinds.includes(v.kind)||typeof v.updated!=='string'||!Number.isFinite(Date.parse(v.updated))||
         !Number.isSafeInteger(v.version)||v.version<1)throw Error('请检查文档格式，标题最多 100 字，正文最多 3 万字');
      if(v.basis!==undefined&&(v.kind!=='实验分析'||!retained(v.basis,v.body)))throw Error('实验分析与原快照不一致，请核对文档。');
    }
    for(const d of docs){
      check(d,true);
      if(!validKey(d.id)||d.id==='new'||ids.has(d.id)||d.archived!==undefined&&typeof d.archived!=='boolean')throw Error('文档编号或归档标记无效');
      ids.add(d.id);
      if(d.previous!==undefined){
        check(d.previous,false);
        if(d.previous.version+1!==d.version)throw Error('请检查文档版本');
      }
    }
    if(new TextEncoder().encode(JSON.stringify(docs)).length>300000)throw Error('含上一版本的项目文档超过 300 KB，请精简内容或改用外部文档链接');
  }
  function put(docs,input,at){
    const old=docs.find(d=>d.id===input.id);
    if((old?.version||0)!==input.version)throw Error('文档已有新版本。请保留草稿并核对，不会覆盖已保存的正文。');
    const next={id:input.id,title:input.title.trim(),body:input.body,kind:input.kind,updated:at,version:input.version+1};
    const proof=retained(input.basis||old?.basis,next.body);
    if(proof&&next.kind==='实验分析')next.basis=proof;
    if(old?.assistant||input.assistant)next.assistant=old?.assistant||input.assistant;
    if(old){
      const {title,body,kind,updated,version}=old;
      next.previous={title,body,kind,updated,version,...(old.assistant?{assistant:old.assistant}:{}),...(old.basis?{basis:old.basis}:{})};
    }
    const list=[next,...docs.filter(d=>d!==old)];
    validate(list);
    return list;
  }
  // A deliberately small Markdown subset. Raw HTML and unsupported links remain plain text.
  const tokens=s=>s.matchAll(/\*\*([^*\n]+)\*\*|`([^`\n]+)`|\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]{1,2048}|#projects\/[1-9]\d{0,15}\/(?:(?:docs\/[a-z0-9_-]{1,64}|memory\/[a-z0-9_-]{1,80})\/v[1-9]\d{0,15}|(?:overview|history|experiments|follow|docs|memory)(?:\/[a-z0-9_-]{1,80})?))\)/gi);
  // Shared line numbers for the reader, phrase lookup and optional model excerpts.
  function* prose(doc){
    const lines=doc.body.split(/\r?\n/);
    let fence='';
    for(const [i,raw] of lines.entries()){
      const s=raw.trim(),delimiter=/^(\x60{3,}|~{3,})/.exec(s)?.[1];
      if(delimiter){
        if(!fence)fence=delimiter;
        else if(s.startsWith(fence)&&!s.slice(delimiter.length).trim())fence='';
        continue;
      }
      if(fence||!s||s.startsWith('>')||/^(?: {4}|\t)/.test(raw))continue;
      yield {line:i+1,raw:s};
    }
  }
  // Only recognized project paths with the displayed version are active.
  function reportMemoryCitation(line){
    const m=/^\[(核对(?:决定|下一步)(?: (?:[1-9]|1[0-2]))? · v([1-9]\d{0,15}))\]\((#projects\/[1-9]\d{0,15}\/memory\/[a-zA-Z0-9_-]{1,80}\/v\2)\)$/.exec(line);
    if(m)return {label:m[1],href:m[3]};
  }
  function* localLinks(src){
    if(!src.includes('#projects/'))return;
    for(const line of src.split(/\r?\n/)){
      for(const m of tokens(line))if(m[4]?.startsWith('#projects/'))yield m[4];
    }
  }
  function citesNotes(src){
    for(const href of localLinks(src))if(/^#projects\/\d+\/memory\/[^/]+\/v\d+$/.test(href))return true;
    return false;
  }
  const generated=d=>d.assistant||(/^>\s*公司 AI 生成/m.test(d.body)?'company':/^>\s*助理整理/m.test(d.body)?'local':'');
  function markdown(src,locate=false){
    const escape=value=>value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    function inline(s){
      let html='',pos=0;
      for(const m of tokens(s)){
        html+=escape(s.slice(pos,m.index));pos=m.index+m[0].length;
        if(m[1])html+='<strong>'+escape(m[1])+'</strong>';
        else if(m[2])html+='<code>'+escape(m[2])+'</code>';
        else if(m[4].startsWith('#projects/')){
          html+='<a class="vw-local-ref" href="'+escape(m[4])+'">'+escape(m[3])+'</a>';
        }
        else{
          let safe;
          try{const url=new URL(m[4]);if(!url.username&&!url.password)safe=url.href;}catch{}
          html+=safe?'<a target="_blank" rel="noopener noreferrer" href="'+escape(safe)+'">'+escape(m[3])+'</a>':escape(m[0]);
        }
      }
      return html+escape(s.slice(pos));
    }
    let html='',list='',number=0;
    for(const line of src.split(/\r?\n/)){
      number++;
      const match=/^(#{1,3}|[-*]|\d+\.|>)\s+(.+)$/.exec(line);
      const tag=match?(match[1].startsWith('#')?'h'+(match[1].length+1):match[1]==='>'?'blockquote':'li'):'p';
      const group=tag==='li'?(/\d/.test(match[1])?'ol':'ul'):'';
      if(group!==list){
        if(list)html+='</'+list+'>';
        if(group)html+='<'+group+'>';
        list=group;
      }
      if(line.trim())html+='<'+tag+(locate?' data-vw-line="'+number+'"':'')+'>'+inline(match?.[2]||line)+'</'+tag+'>';
    }
    return html+(list?'</'+list+'>':'');
  }
  return {kinds,maxBody,lengthWarning,validate,put,markdown,mark,stable,overviewKey,basis,retained,reportMemoryCitation,localLinks,citesNotes,generated,prose};
})();

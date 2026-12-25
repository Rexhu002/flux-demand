'use strict';
// Local phrase lookup against the saved editions of a single visible project.
// Search terms, matches and line numbers are not persisted or sent to the
// model. No downloaded PRD, other user's private notes or draft is consulted.
globalThis.ProjectLibrary=(()=>{
  const limit=5;
  const kind=name=>name==='纪要'?'会议纪要':name==='分析稿'?'实验分析':
    ['会议纪要','方案','实验分析','笔记'].includes(name)?name:'';
  function parse(value){
    if(typeof value!=='string'||value.length>200||/[\r\n]/.test(value))return;
    const q=value.trim().replace(/[？?。！!]+$/,'').replace(/^(?:请问|请|麻烦)?(?:帮我)?(?:在)?(?:这个项目|本项目|项目)?/,'');
    let m=/^(?:哪(?:一|几)?[份篇个条]|哪些|有哪[份篇些])(?:项目)?(会议纪要|纪要|文档|方案|实验分析|分析稿|笔记|资料)(?:里|中|上)?(?:有|包含|写到|写了|写过|记录了|提过|说到|提到过?|提及|讨论过|讲过)(?:了|过)?\s*[：:]?\s*(.+?)\s*(?:呢|吗)?$/.exec(q);
    if(!m)m=/^(?:在)?(会议纪要|纪要|文档|方案|实验分析|分析稿|笔记|资料)(?:里|中)?(?:搜索|查找|检索|找一?下?|搜一?下?)\s*[：:]?\s*(.+)$/.exec(q);
    if(!m)m=/^(?:搜索|检索|查找|搜)(?:项目)?(会议纪要|纪要|文档|方案|实验分析|分析稿|笔记|资料)(?:里|中)?\s*[：:]?\s*(.+)$/.exec(q);
    if(!m){
      const tail=/^(.{1,140}?)\s*(?:出现|记录|提到|写)?在(?:了)?哪(?:一|几)?[份篇个条些](?:项目)?(会议纪要|纪要|文档|方案|实验分析|分析稿|笔记|资料)(?:里|中|上)?(?:提到过?|写过|讨论过|有记录)?(?:呢|的)?$/.exec(q);
      if(tail)m=[tail[0],tail[2],tail[1]];
    }
    if(!m)return;
    const raw=m[2].trim(),term=raw.replace(/^[「『“‘《"'](.+)[」』”’》"']$/,'$1').trim();
    if(!term||term.length>120||/^[：:、「」『』“”‘’《》"']+$/.test(term))return;
    if(raw===term&&/^(?:什么|哪些|内容|啥|记录|了|过|文档|(?:引用|资料|来源)?(?:要|已|有|需要|需要重新)?(?:更新|修改|变化|改动|失效|过期|变更|新版本|核对|复核|调整|待核对)(?:了|吗|呢)?)$/.test(term))return;
    return {kind:kind(m[1]),term};
  }
  const clean=s=>String(s||'').replace(/\s+/g,' ').trim();
  const normalized=s=>clean(s).replace(/[\uff01-\uff5e]/g,c=>String.fromCharCode(c.charCodeAt(0)-0xfee0)).toLowerCase();
  const stamp=docs=>ProjectDocs.mark(docs.filter(d=>!d.archived).map(d=>[d.id,ProjectPaper.mark(d)]));
  function clip(s,at,n){
    const begin=Math.max(0,at-48),end=Math.min(s.length,Math.max(at+n+68,begin+122));
    return (begin?'…':'')+s.slice(begin,end)+(end<s.length?'…':'');
  }
  function excerpt(doc,term){
    const title=normalized(doc.title).includes(term);
    const pointer=!!ProjectDocs.generated(doc)||!ProjectDocs.localLinks(doc.body).next().done;
    if(pointer)return {title,pointer};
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
      const plain=clean(s.replace(/^\s*(?:#{1,6}|[-*+]|\d+\.)\s+/,'')
        .replace(/\[([^\]\n]{1,200})\]\(https?:\/\/[^\s)]{1,2048}\)/gi,'$1')
        .replace(/https?:\/\/\S+/gi,' ').replace(/\*\*|[\x60]/g,''));
      const pos=normalized(plain).indexOf(term);
      if(pos>=0)return {title,line:i+1,text:clip(plain,pos,term.length)};
    }
    return {title};
  }
  function matches(docs,{term,kind}){
    const hits=[],key=normalized(term);
    let pointers=0,checked=0;
    if(key)for(const d of docs){
      if(d.archived||kind&&d.kind!==kind)continue;
      checked++;
      const part=excerpt(d,key);
      if(part.pointer)pointers++;
      if(!part.title&&!part.line)continue;
      hits.push({group:'doc',at:d.updated,title:d.title+' · v'+d.version+(part.line?' · 第 '+part.line+' 行':' · 标题匹配'),
        text:part.text||(part.pointer?'仅匹配标题，请打开原文核对出处。':'在标题中找到，请查看原文。'),
        source:{type:'docs',id:d.id,version:d.version,...(part.line?{line:part.line}:{}),mark:ProjectPaper.mark(d)}});
    }
    hits.sort((a,b)=>Number(!a.source.line)-Number(!b.source.line)||b.at.localeCompare(a.at)||a.source.id.localeCompare(b.source.id));
    return {hits,pointers,checked};
  }
  function search(docs,{term,kind},offset=0){
    const {hits,pointers,checked}=matches(docs,{term,kind});
    const start=offset>0&&offset<hits.length?offset:0;
    const summary=hits.length?'找到 '+hits.length+' 份'+(kind||'文档'):'未找到「'+term+'」';
    const lines=hits.slice(start,start+limit);
    const scope='已查 '+checked+' 份'+(kind||'文档')+'的当前版本。'+(hits.length?'每份列出首处匹配。':'');
    const range=hits.length>limit?'本页第 '+(start+1)+(lines.length>1?'–'+(start+lines.length):'')+' 份。':'';
    const notice=range+scope+(pointers?'其中 '+pointers+' 份助理稿或含项目引用的文档只查标题。':'')+'不查草稿、归档、引用段落、代码块和外链正文。';
    return {title:summary,lines,notice,library:{term,kind,offset:start,more:start+limit<hits.length,stamp:stamp(docs)}};
  }
  function move(text,prior){
    if(!prior||typeof text!=='string')return;
    const q=text.replace(/\s+/g,'').replace(/[?？。！!]+$/,'');
    if(/^(?:更多文档|下一页|后面几份|还有呢)$/.test(q)&&prior.more)return {...prior,offset:prior.offset+limit};
    if(/^(?:上页文档|上一页|前面几份)$/.test(q)&&prior.offset)return {...prior,offset:Math.max(0,prior.offset-limit)};
  }
  const changed=()=>Object.assign(Error('项目文档已变化，请刷新后重新查找。'),{staleWorkspace:true,staleEvidence:true});
  function current(row,answer){
    return !!row&&!!answer?.library&&answer.library.stamp===stamp(ProjectWriter.docs(row))&&
      answer.demandVersion===FlowMemoryStore.open(row).expected;
  }
  async function read(row,query){
    const store=FlowMemoryStore.open(row);
    if(!store.current()||!store.expected||workspaceState.access?.restricted)throw changed();
    let data;
    try{data=await store.load({view:'versions'});}
    catch(error){
      if([401,403,404].includes(error.status))throw changed();
      throw Error('暂时无法核对项目版本，请稍后再试。');
    }
    if(!store.current()||data.version!==store.expected||data.personal!==(row.visibility==='private')||
        data.archived!==!!row.archived)throw changed();
    const docs=ProjectWriter.docs(row),restart=query.stamp&&query.stamp!==stamp(docs);
    const result=search(docs,query,restart?0:query.offset);
    if(restart)result.notice='查阅范围有变化，已从第一份重新列出。'+result.notice;
    return {...result,demandVersion:store.expected,privateOnly:!!data.personal};
  }
  // Navigation uses the normal versioned document URL. Only the next
  // matching render in this tab receives the line hint, never a search term.
  let target;
  function go(row,source){
    const href=FlowEvidence.href(row,source);
    if(!source.line&&!source.heading){location.hash=href;return;}
    if(ProjectPaper.focus(row,source))return;
    target={key:ProjectSpace.userKey(),href,source};
    if(location.hash===href)ProjectSpace.render();
    else location.hash=href;
  }
  function arrive(row,d){
    const hint=target;
    target=null;
    if(!hint||hint.key!==ProjectSpace.userKey()||hint.href!==location.hash||!d||d.id!==hint.source.id||
      d.version!==hint.source.version||hint.source.mark&&hint.source.mark!==ProjectPaper.mark(d))return;
    requestAnimationFrame(()=>{
      if(location.hash===hint.href&&hint.key===ProjectSpace.userKey())ProjectPaper.focus(row,hint.source);
    });
  }
  function control(){
    return '<div class="vw-find"><label class="v-search">'+icon('search')+
      '<input type="search" aria-label="搜索项目文档标题或正文" placeholder="搜索标题或正文" maxlength="120" autocomplete="off" spellcheck="false"></label>'+
      '<button type="button" class="v-link" aria-label="清空文档搜索" hidden>清空</button></div>'+
      '<div class="vw-found" hidden><small role="status"></small><div></div><small data-vw-scope></small></div>';
  }
  function highlight(value,key){
    const at=normalized(value).indexOf(key),s=clean(value);
    if(at<0)return esc(s);
    return esc(s.slice(0,at))+'<mark>'+esc(s.slice(at,at+key.length))+'</mark>'+esc(s.slice(at+key.length));
  }
  // A single search survives navigation between documents only. It is not
  // part of the project record, the draft, the visit history or the URL.
  let recent;
  function directory(root,row){
    const index=root.querySelector('.vw-index'),input=index?.querySelector('.vw-find input');
    if(!input){recent=null;return;}
    const who=ProjectSpace.userKey(),key=who+'/'+row.id,box=index.querySelector('.vw-found');
    const clear=index.querySelector('.vw-find button'),list=box.querySelector('div'),status=box.querySelector('[role=status]');
    const scope=box.querySelector('[data-vw-scope]');
    const active=()=>index.isConnected&&who===ProjectSpace.userKey()&&index.dataset.vwProject===String(row.id);
    let timer,items=[],composing=false;
    function change(){
      clearTimeout(timer);
      if(!active())return;
      const term=input.value.trim(),show=!!term;
      index.toggleAttribute('data-vw-searching',show);
      box.hidden=!show;
      clear.hidden=!input.value;
      recent=input.value?{key,value:input.value}:null;
      if(!show){items=[];list.replaceChildren();return;}
      const {hits,checked,pointers}=matches(ProjectWriter.docs(row),{term});
      items=hits;
      status.textContent=hits.length?'匹配 '+hits.length+' / '+checked+' 份 · 仅列首处':'已查 '+checked+' 份，未找到匹配。';
      const word=normalized(term);
      const selected=index.parentElement.querySelector('[data-vw-reading]')?.dataset.vwReading;
      list.innerHTML=hits.map(({source:s,title,text},i)=>'<a class="vw-hit" data-vw-result="'+i+'" href="'+esc(FlowEvidence.href(row,s))+'" '+
        (s.id===selected?'aria-current="page"':'')+'>'+
        '<span>'+highlight(title,word)+'</span>'+(s.line?'<small>'+highlight(text,word)+'</small>':'')+'</a>').join('');
      scope.textContent=(pointers?pointers+' 份助理稿或含项目引用的文档只查标题。':'')+
        '只查当前保存版本。草稿、归档、引用段落、代码块和外链正文不参与。';
    }
    function reset(){input.value='';change();input.focus();}
    clear.addEventListener('click',reset);
    input.addEventListener('compositionstart',()=>{clearTimeout(timer);composing=true;});
    input.addEventListener('compositionend',()=>{composing=false;change();});
    input.addEventListener('input',()=>{
      if(composing)return;
      clearTimeout(timer);
      if(!input.value)change();
      else timer=setTimeout(change,100);
    });
    input.addEventListener('keydown',event=>{
      if(composing||event.isComposing)return;
      if(event.key==='Escape'&&input.value){event.preventDefault();event.stopPropagation();reset();}
      if(event.key==='Enter'||event.key==='ArrowDown'){
        event.preventDefault();change();
        const hit=list.querySelector('a');
        if(event.key==='Enter')hit?.click();
        else hit?.focus();
      }
    });
    list.addEventListener('keydown',event=>{
      const a=event.target.closest('a[data-vw-result]');
      if(!a||event.altKey||event.metaKey||event.ctrlKey||event.shiftKey)return;
      if(event.key==='Escape'){event.preventDefault();reset();return;}
      if(!['ArrowUp','ArrowDown'].includes(event.key))return;
      event.preventDefault();
      (event.key==='ArrowDown'?a.nextElementSibling||a:a.previousElementSibling||input).focus();
    });
    list.addEventListener('click',event=>{
      const a=event.target.closest('a[data-vw-result]');
      if(!a||event.defaultPrevented||event.button||event.shiftKey||event.ctrlKey||event.altKey||event.metaKey)return;
      event.preventDefault();
      if(!active())return;
      const source=items[+a.dataset.vwResult]?.source;
      const doc=source&&ProjectWriter.docs(row).find(d=>d.id===source.id&&!d.archived);
      if(!doc||ProjectPaper.mark(doc)!==source.mark||input.value!==recent?.value){
        change();toast('搜索结果有变化，请重新选择');return;
      }
      go(row,source.line?source:{...source,heading:true});
    });
    if(recent?.key===key){input.value=recent.value;change();}
    else recent=null;
  }
  if(typeof window!=='undefined')window.addEventListener('hashchange',()=>{
    if(!recent&&!target)return;
    const path=ProjectSpace.route(location.hash);
    if(path?.[2]!=='docs'||recent?.key!==ProjectSpace.userKey()+'/'+path?.[1])recent=null;
    if(target?.href!==location.hash)target=null;
  });
  return {parse,search,matches,read,move,current,go,arrive,control,directory};
})();

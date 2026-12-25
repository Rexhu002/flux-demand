'use strict';
// User-initiated extraction is anchored to an exact line of a saved document.
// Do not infer an owner, due date, status change or business intent from prose.
globalThis.FlowExtract=(()=>{
  const headings={
    follow:['待跟进','跟进事项','待办','待办事项','下一步','后续行动','待核对','行动项','下次跟进','后续安排'],
    hypothesis:['假设','业务假设','待验证','待验证假设','猜想','待确认事项'],
    blocker:['阻塞','当前阻塞','阻塞项','卡点','遇到的阻塞'],
    decision:['决定','已确认事项','已确认决定','已决定','会议决定','会议决议','决议'],
    progress:['进展','项目进展','已完成事项','本次进展']
  };
  const intents=Object.fromEntries(Object.entries(headings).flatMap(([k,names])=>names.map(x=>[x,k])));
  const generated=d=>ProjectDocs.generated(d);
  // Only first-person or explicitly signposted lines in human minutes can
  // supply an unlabelled candidate. Keep the entire line for source checks.
  // Never infer a task owner or carry this classification into a command.
  function spoken(text){
    if(/[?？]|是否|能否|该不该|是不是|要不要|为什么|怎么办|怎么做|在哪里|在哪儿|什么|如何|(?:吗|么|呢)[。！!]*$/.test(text))return '';
    if(/^(?:本周|今天|今日|刚才|会上|最后|我们|团队)?(?:决定(?!性|权|书|因素|了什么)|拍板|敲定).{2,}/.test(text))
      return /尚未|未确定|还没|待定|再定|建议|计划|可能|预计|考虑|假如|如果|假设|似乎/.test(text)?'hypothesis':'decision';
    if(/^(?:仍然|还|目前|当前|现在|项目|研发|实验|我们)?(?:卡在|卡住了|被卡在|受阻于).{2,}/.test(text)&&
        !/恢复|解决|解除|打通|可能|假设|如果/.test(text))return 'blocker';
    if(/^(?:我猜(?:测)?|我怀疑|初步怀疑|我的猜测是|我在想|猜想是).{2,}/.test(text))return 'hypothesis';
    if(/^(?:下一步|接下来)(?:先|找|等|需要|请|由|安排|核对|补齐|确认|跟进|检查|对齐|继续|复查|复核).+/.test(text))return 'follow';
    return '';
  }
  function items(d){
    const clips=[],via=d&&!d.archived&&generated(d),seen=new Set();
    if(!d?.version||d.archived||!d.body)return clips;
    let group='',fence='';
    const lines=d.body.split(/\r?\n/);
    for(let i=0;i<lines.length;i++){
      const raw=lines[i],s=raw.trim();
      const delimiter=/^(\x60{3,}|~{3,})/.exec(s)?.[1];
      if(delimiter){
        if(!fence)fence=delimiter;
        else if(s.startsWith(fence)&&!s.slice(delimiter.length).trim())fence='';
        continue;
      }
      if(fence||!s||s.startsWith('>')||/^(?: {4}|\t)/.test(raw))continue;
      const heading=/^#{1,6}\s+(.+)$/.exec(s);
      if(heading){
        const title=heading[1].replace(/[*：:\s]+$/,'').replace(/^\*+/,'');
        group=Object.hasOwn(intents,title)?intents[title]:'';
        continue;
      }
      let text=s.replace(/^(?:[-*+•]|\d+[.)、])\s+/,'');
      if(/^\[(?:x|X|✓|√|已完成|已处理)\]/.test(text))continue;
      let action=group;
      if(/^\[ \]\s+/.test(text)){action='follow';text=text.slice(3).trim();}
      const pair=/^\**([^：:*\n]{2,10})\**\s*[:：]\**\s*(.*)$/.exec(text);
      if(pair&&Object.hasOwn(intents,pair[1])){
        action=intents[pair[1]];
        text=pair[2].trim();
      }
      if(!action&&!via&&d.kind==='会议纪要')action=spoken(text);
      if(!action||!text||text.length>(action==='follow'&&!via?2000:500)||/^(?:[-./—…_\s]+|暂无(?:内容|记录|待办|进展|阻塞)?|待补充|无|无待办|略|待填写|TBD|TODO)[。.！]?$/i.test(text)||
        /^[>|#]|[\x00-\x08\x0b-\x1f\x7f]/.test(text))continue;
      if(action==='follow'&&/^(?:已完成|已处理|已取消|无需跟进|不用跟进|取消跟进)/.test(text))continue;
      if(action==='decision'&&/[?？]|尚未|未确定|未决定|待确认|是否|假设|拟定|计划|可能|建议|预计|考虑|如果|还没/.test(text))action='hypothesis';
      // A suggested task from a model is also a hypothesis until reviewed.
      const intent=via?'hypothesis':action;
      const key=JSON.stringify([intent,text]);
      if(seen.has(key))continue;
      seen.add(key);
      clips.push({intent,text,line:i+1,via:via||''});
    }
    return clips;
  }
  function minutes(text){
    if(typeof text!=='string'||!text.includes('\n')||text.length>ProjectDocs.maxBody)return [];
    const result=items({kind:'会议纪要',version:1,body:text});
    return result.length>=2?result:[];
  }
  // Preserve pasted text before deciding its destination. Choosing a longer
  // document is local. It must never relax note, command or model limits.
  function capture(text,{mode='',chat=false,write=true}={}){
    const warning=ProjectDocs.lengthWarning(text);
    if(warning)return {kind:'limit',hint:warning};
    const limit=chat?1000:2000;
    if(!write||mode&&mode!=='minutes')return text.length>limit?
      {kind:'limit',hint:'已保留 '+text.length+' 个字符。单条内容最多 '+limit+' 字，请精简'+(write?'或切换为会议纪要。':'。')}:null;
    const clips=minutes(text);
    if(mode==='minutes'||clips.length)return {kind:'minutes',clips};
    if(text.length>limit)return {kind:'document',hint:'共 '+text.length+' 个字符，可转为项目笔记草稿。不会发送给模型。'};
    return null;
  }
  const same=(a,b)=>a?.kind==='document'&&b?.kind==='document'&&a.docId===b.docId&&a.intent===b.intent&&a.quote===b.quote;
  function origin(doc,command){
    const clip=items(doc).find(v=>v.line===command.extractLine);
    if(!clip||clip.text!==command.text||clip.intent!==command.kind)
      throw Object.assign(Error('摘录与当前文档不符，请重新核对原文与类型。'),{status:409});
    return {kind:'document',label:doc.title,docId:doc.id,line:clip.line,at:doc.updated,
      quote:clip.text,intent:clip.intent,via:clip.via};
  }
  function summary(doc,all){
    const bySource=new Map();
    for(const n of all){
      const cited=n.initialExcerpt||n;
      if(cited.origin?.kind!=='document'||cited.origin.docId!==doc.id||n.state==='withdrawn')continue;
      bySource.set(JSON.stringify([cited.origin.intent,cited.origin.quote]),
        cited===n?cited:{...cited,replacedBy:n.version});
    }
    return items(doc).flatMap(c=>{
      const saved=bySource.get(JSON.stringify([c.intent,c.text]));
      return saved?[{line:c.line,id:saved.id,version:saved.version,kind:saved.kind,state:saved.state,docVersion:saved.doc.version,
        ...(saved.replacedBy?{replacedBy:saved.replacedBy}:{})}]:[];
    });
  }
  // A small comparison marker keeps the attention projection free of the
  // original full text. Review the actual text before linking or writing.
  const marker=(intent,text,via)=>ProjectDocs.mark([intent,text,via||'']);
  const ref=n=>n.origin?.kind==='document'?marker(n.origin.intent,n.origin.quote,n.origin.via):'';
  // Many cards can refer to the same long document. Index only when an
  // earlier edition is being checked, and release with the in-memory document.
  const indexes=new WeakMap();
  function find(doc,n){
    let entry=indexes.get(doc);
    if(!entry||entry.body!==doc.body||entry.version!==doc.version||entry.assistant!==doc.assistant||entry.kind!==doc.kind){
      const excerpts=items(doc);
      entry={body:doc.body,version:doc.version,assistant:doc.assistant,kind:doc.kind,excerpts};
      indexes.set(doc,entry);
    }
    if(!n.extract)return entry.excerpts.find(c=>c.intent===n.origin.intent&&c.text===n.origin.quote&&c.via===n.origin.via);
    if(!entry.markers){
      entry.markers=new Map();
      for(const c of entry.excerpts)entry.markers.set(marker(c.intent,c.text,c.via),c);
    }
    return entry.markers.get(n.extract);
  }
  function change(n,docs){
    if(!n.doc||(!n.extract&&n.origin?.kind!=='document'))return;
    const doc=docs.find(d=>d.id===n.doc.id&&!d.archived);
    if(!doc)return {reason:'原文档不可用'};
    if(n.doc.version===doc.version)return {doc,reason:''};
    const exact=find(doc,n);
    const reason=!exact?'v'+doc.version+' 未找到原摘录，内容或分类可能已调整':
      (doc.basis?.segment||null)!==(n.segment||null)?'原文档关联的实验段已有变化':'';
    return {doc,reason,line:exact?.line};
  }
  const taskKey=(doc,text)=>ProjectDocs.mark([doc.id,text]);
  // An edited follow-up keeps its original sentence fingerprint. Only
  // older, unmarked records use matching text in this same document.
  function taskIndex(row,d,feedback){
    const linked=new Map();
    for(const task of feedback){
      if(task.demandId!==row.id||task.sourceDoc?.id!==d.id||!Number.isSafeInteger(task.sourceDoc.version)||
        task.sourceDoc.version<1||task.sourceDoc.version>d.version)continue;
      const key=task.sourceDocMark||taskKey(d,task.text.trim());
      if(!linked.has(key))linked.set(key,[]);
      linked.get(key).push(task);
    }
    return c=>linked.get(taskKey(d,c.text))||[];
  }
  return {items,minutes,capture,origin,same,summary,generated,change,ref,taskKey,taskIndex};
})();

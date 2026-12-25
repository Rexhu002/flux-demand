'use strict';
// A recovery is a statement by a person, not an automatic status transition.
// The optional link always targets a specific, still-open version of their own note.
globalThis.FlowRecovery=(()=>{
  function recovery(value){
    const t=String(value||'').trim();
    if(/[?？]|(?:吗|嘛|呢|么)[。！!]*$|是否|什么|哪些|怎么|能否|如何|谁|请问|麻烦|帮我/.test(t))return false;
    if(/尚未|还没|没有解决|未恢复|并未|没能|不能|无法|仍|依旧|还在|再次|又卡|只有|部分|还差|但|不过|尚需|还需|暂未|未能|待确认|待核对|待验证|复发|又失败|不是|并非|未解决|没解决|没恢复|不代表|不算/.test(t))return false;
    if(/计划|下周|明天|预计|准备|希望|应该|如果|假如|等.{0,20}(?:解决|修复|恢复|处理|打通)|一旦|不确定|可能|猜测|听说|据说|好像|疑似|看起来|以为|建议|假设|似乎|怀疑|需要|以后|过去|此前|上次|曾经|去年|有望/.test(t))return false;
    return /(?:已经|现已|均已|都已|已)(?:全部|完全|正式|顺利)?(?:解决|排除|恢复|补齐|修复|解除|打通|处理完|搞定|开通|补全|修好|清除)|(?:解决|处理完|恢复|补齐|排除|修复|解除|打通|搞定|开通|修好)了|不再阻塞|不再卡住|不卡了/.test(t);
  }
  // Only suggest a link when the two statements have a concrete topic in
  // common. A more recent unrelated note must not silently win a tie.
  function terms(value){
    const chunks=String(value).toLowerCase().replace(/目前|今天|今日|昨天|现在|已经|之前的?|问题|这边|项目|需求|实验|卡在|阻塞|卡住|解决|补齐|恢复|解除|排除|无法|受阻|进展|数据|还没|正在等?|暂时|一下|成功|全部|处理|修复|搞定|开通|修好|可以|还有|比较|完成|导致|因为/g,' ').match(/[a-z0-9_]+|[\u3400-\u9fff]+/g)||[];
    const result=new Set();
    for(const chunk of chunks){
      if(/^[a-z0-9_]/.test(chunk)){
        if(chunk.length>1&&/[a-z]/.test(chunk))result.add(chunk);
      }else for(let i=1;i<chunk.length;i++)result.add(chunk.slice(i-1,i+1));
    }
    return result;
  }
  function candidates(items,text,segment,personal){
    const words=terms(text);
    return FlowMemory.latest(items).filter(n=>n.kind==='blocker'&&n.state==='open'&&n.mine&&
      !!n.personal===personal&&(!n.segment||n.segment===segment)).map(n=>{
      const match=Array.from(terms(n.text)).filter(k=>words.has(k));
      return {n,score:match.length};
    }).filter(m=>m.score).sort((a,b)=>b.score-a.score||b.n.seq-a.n.seq).slice(0,8).map(m=>m.n);
  }
  const command=(n,text,chat=false)=>({op:'verify',id:n.id,baseVersion:n.version,state:'resolved',result:text,...(chat?{via:'chat'}:{})});

  function acceptsMessage(m){
    return m.origin==='message'&&m.kind==='progress'&&recovery(m.text);
  }
  function eligible(m,n,current){
    if(!acceptsMessage(m)||!n||!n.mine||n.personal||n.kind!=='blocker'||n.state!=='open'||
      (m.segment??null)!==(current??null)||(n.segment??null)!==(current??null))return false;
    // Two approved IM messages can have been sent before either was reviewed.
    // An edited note or a reopened issue establishes a newer lower bound.
    const at=n.op==='add'&&!n.origin?.edited&&n.origin?.kind==='message'?n.origin.at:n.at;
    const later=Date.parse(m.occurredAt)>=Date.parse(at);
    return later&&candidates([n],m.text,current,false).length===1;
  }
  function source(m,decision){
    return {id:m.id,kind:m.origin,label:m.label,at:m.occurredAt,
      edited:decision.text!==m.text||decision.kind!==m.kind};
  }
  function label(n){
    const s=n.verificationOrigin;
    if(s?.kind==='message')return ['根据群消息确认解决',s.label,globalThis.FlowStory?.time(s.at)?.slice(0,16)||s.at,
      s.edited&&'收录时有调整'].filter(Boolean).join(' · ');
    return n.verificationVia==='chat'?'在对话中确认解决':'';
  }
  return {recovery,candidates,command,acceptsMessage,eligible,source,label};
})();

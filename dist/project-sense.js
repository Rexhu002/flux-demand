'use strict';
// Shared, read-only hints about a person's words. The adapter, project state,
// membership and actual follow-ups are never changed by these functions.
globalThis.ProjectSense=(()=>{
  const marked=/^(进展|进度|阻塞|卡点|决定|决策|待验证|假设|下一步|待办|行动项)\s*[：:]\s*(.+)$/;
  const tags={进展:'progress',进度:'progress',阻塞:'blocker',卡点:'blocker',决定:'decision',决策:'decision',
    待验证:'hypothesis',假设:'hypothesis',下一步:'action',待办:'action',行动项:'action'};
  const uncertain=/如果|假如|若是?|一旦|除非|只要|否则|的话|可能|预计|计划|待确认|建议|考虑|尚未决定|还没决定|再决定|是否|据说|转述|听说|假设|怀疑|似乎|也许/;
  const action=/^(?:下一步|接下来|待办[：:]|行动项[：:]|(?:今天|明天|后天|本周|下周|这周|周[一二三四五六日天]|星期[一二三四五六日天]|\d{1,2}月\d{1,2}日|\d{4}-\d\d-\d\d)(?:上午|下午|晚上)?)[^，。；]{0,16}?(?:复核|再看|回看|排查|核对|检查|跟进|复查|对齐|确认|复盘|复测|验证|补齐|同步|评估|提醒)/;
  const nextStep=t=>!uncertain.test(t)&&!/已(?:经)?|过了|完成|[了过]$|[?？]/.test(t)&&
    (action.test(t)&&!/[，。；,;].+/.test(t)||globalThis.ProjectFocus?.reviewClause(t));
  function clause(s){
    const explicit=marked.exec(s);
    if(explicit)return {kind:tags[explicit[1]],text:explicit[2].trim()};
    const t=s.replace(/^(?:但(?:是)?|同时|另外|不过)\s*/,'');
    const done=/已(?:经)?(?:解除|解决|恢复|排除|打通|修复|完成|上线|交付|通过|补齐|开工|提交|对齐)|恢复了|不再阻塞|没有阻塞|完成了|已暂停|已进入/.test(t);
    if(nextStep(t)&&!done)return {kind:'action',text:s};
    if(!done&&/卡在|卡住|受阻|阻塞|被卡|无法继续|仍缺|未恢复|还没齐|未补齐|还没补齐|还缺|缺少权限|未解决|尚未打通/.test(t))
      return {kind:'blocker',text:s};
    if(!/不决定|未决定|决定权|没决定|决定性|未确认|没确认/.test(t)&&
      /(?:决定|拍板|已确定|敲定|达成一致|暂不放量|先不放量|暂停放量|先别放量|暂缓放量)/.test(t))return {kind:'decision',text:s};
    if(done)return {kind:'progress',text:s};
  }
  // Only split independent, unambiguous statements. Qualifiers stay with the
  // assertion they qualify. Questions, change commands and long minutes keep
  // their existing routes. Full text is retained in the unsent form on cancel.
  function split(raw){
    const text=String(raw||'').trim();
    if(!text||text.length>2000||/[\r\n?？“”「」"‘’《》\x00-\x08]|https?:|AD-\d+|(?:SID|状态|流量|排期)\s*(?:改成|改为|调整|修改|切换|[=＝])|(?:怎么办|什么|为啥|为什么|怎么样|吗|呢)[。！!]*$/i.test(text)||
      uncertain.test(text)||/^(?:请|帮我|给我|能不能|记一下|记录[：:])|要是|没问题|(?:上次|之前|此前)决定/.test(text))return [];
    const chunks=text.replace(/((?:先不|暂不|暂停)放量)(?=等(?:够|满|本段|干预后))/,'$1，').split(/[，；;。！!]|(?<!\d),|,(?!\d)/u).map(s=>s.trim()).filter(Boolean);
    if(chunks.length<2||chunks.length>6)return [];
    // A comma inside a wait does not make the preceding requirement an
    // independent decision. Keep every qualifier verbatim for confirmation.
    const pair=/^([^，；;。！!,]+)[，；;。！!,]\s*(?:待办[：:]\s*)?(.+?)[。！!]*$/.exec(text);
    if(pair&&pair[1].length<=500&&pair[2].length<=500&&globalThis.ProjectFocus?.reviewClause(pair[2])){
      const first=clause(pair[1].trim());
      if(first?.kind==='decision'&&!globalThis.ProjectFocus.declines(first.text))
        return [first,{kind:'action',text:pair[2].trim()}];
    }
    if(/等到.+(?:再|就)/.test(text))return [];
    const out=[];
    for(const chunk of chunks){
      const hit=clause(chunk);
      if(!hit){
        // A trailing reason must not be dropped or promoted into an action.
        if(!out.length||!/^(?:因为|原因|等待|等|直到|仍需|需要等|由于)/.test(chunk))return [];
        out.at(-1).text+='，'+chunk;
      }else out.push(hit);
    }
    if(new Set(out.map(x=>x.kind)).size<2||out.some(x=>!x.text||x.text.length>500))return [];
    return out;
  }
  // A possible disagreement is a reason to compare the two sources. Never
  // choose the winning side by write time, or interpret a question as a vote.
  function position(text){
    const t=String(text||'').trim().replace(/\s+/g,'');
    if(!t||t.length>500||uncertain.test(t)||/[?？“”「」]|要不要|怎么|为啥|为什么|未定|未决定|没决定|未确认|无法确定|取消决定|已撤回|更正为|改为|原本|原先|之前|此前|上次|不再不|不是不|并非不|不建议|没说|尚未|还没|未放量|已放量|放量后|放量前|能否|再决定|要是/.test(t))return;
    const mentions=t.match(/放量/g);
    if(mentions?.length!==1)return;
    const lead=t.split('放量')[0];
    const hold=/(?:先不|暂不|先别|暂时不|不再|不|暂停|推迟|暂缓|取消|停止|禁止|延后|不要|暂时停止)(?:继续|扩大|进行)?$/.test(lead);
    if(!hold&&(!/决定|确定|确认|同意|开始|继续|执行|可以|允许|拍板|敲定|达成一致/.test(lead)||/不|没|未|看完|复核|再看|评估|讨论|观察|考虑|等待|等|暂缓|暂停|停止/.test(lead)))return;
    const subject=t.split(/[，。；,;]/).find(c=>c.includes('放量'))||t;
    const platform=subject.match(/安卓|Android|iOS|苹果|全端/ig)?.map(p=>/安卓|android/i.test(p)?'安卓':p==='全端'?p:'iOS')||[];
    const group=subject.match(/(?:策略|实验组|组)[A-Za-z0-9]+|[A-Za-z0-9]+组/g)||[];
    const date=subject.match(/(?:下|本|这)?(?:周|星期)[一二三四五六日天]|(?:今|明|后)天|\d{4}-\d\d-\d\d|\d{1,2}月\d{1,2}日/g)||[];
    if([platform,group,date].some(a=>a.length>1))return;
    return {hold,platform:platform[0],group:group[0],date:date[0]};
  }
  function opposite(a,b){
    return !!(a&&b&&a.hold!==b.hold&&['platform','group','date'].every(k=>!a[k]||!b[k]||a[k]===b[k]));
  }
  const rolloutLimit=32;
  function conflicts(notes,segment,personal=false,docs){
    const pool=notes.filter(n=>n?.kind==='decision'&&n.state==='open'&&!n.replacedBy&&!n.warning&&
      (n.segment||null)===(segment||null)&&!!n.personal===personal&&n.origin?.kind!=='system'&&!globalThis.FlowMemory?.generated(n)&&
      (!docs||!FlowMemory.review(n,docs,segment).length))
      .map(n=>({n,p:n.position||position(n.text)})).filter(x=>x.p);
    for(let i=0;i<pool.length;i++){
      const a=pool[i];
      for(let j=i+1;j<pool.length;j++){
        const b=pool[j];
        if(a.n.id!==b.n.id&&opposite(a.p,b.p))return [[a.n,b.n]];
      }
    }
    return [];
  }
  // A busy journal can push both versions off the first page. Return at
  // most one conflicting pair, keeping page order and pagination untouched.
  function supplement(notes,segment,personal){
    const recent=notes.filter(n=>n.kind==='decision'&&n.state==='open'&&!!n.personal===!!personal&&
      (n.segment||null)===(segment||null)&&n.text.includes('放量')).slice(0,rolloutLimit);
    const pair=conflicts(recent,segment,!!personal)[0];
    return pair?{decisionPair:pair}:{};
  }
  function currentNotes(page){
    return FlowMemory.latest([...(page.items||[]),...(page.heads||[]),...(page.decisionPair||[])]);
  }
  // A draft is not an assignment. Resolve only the complete actor token, not
  // a substring in the task description. Anchor relative dates to the saved
  // edition in Beijing, even if the form is opened on another day.
  function followDefaults(note,people,today){
    let owner='',dueDate='';
    if(note.kind!=='action'||note.origin||note.personal)return {owner,dueDate};
    const t=note.text.trim();
    const prefix=/^(?:下一步|接下来|待办|行动项)?[\s：:]*(今天|明天|后天|本周[一二三四五六日天]|下周[一二三四五六日天]|周[一二三四五六日天]|星期[一二三四五六日天]|\d{1,2}月\d{1,2}日|\d{4}-\d\d-\d\d)?(?:上午|下午|晚上)?\s*(?:由|请)?\s*/.exec(t);
    const when=prefix[1];
    let date='';
    if(when&&/^\d{4}-\d\d-\d\d$/.test(when))date=when;
    else if(['今天','明天','后天'].includes(when)&&Number.isFinite(Date.parse(note.at))){
      const offset=['今天','明天','后天'].indexOf(when);
      date=new Date(Date.parse(note.at)+8*3600000+offset*86400000).toISOString().slice(0,10);
    }
    if(date&&date>=today&&Number.isFinite(Date.parse(date))&&new Date(date).toISOString().slice(0,10)===date&&
      !/(?:今天|明天|后天|周[一二三四五六日天]|\d+月\d+日|\d{4}-\d\d-\d\d)/.test(t.slice(prefix[0].length)))dueDate=date;
    const match=/^@?([^\s，、,；;：:]{2,48}?)\s*(?:负责)?(?:复核|再看|回看|排查|核对|检查|跟进|复查|对齐|确认|复盘|复测|验证|补齐|同步|评估)/.exec(t.slice(prefix[0].length));
    if(match&&!/^(?:我们|大家|本人|自己|同学|团队|研发|产品|项目组|运营|设计|测试)$/.test(match[1])){
      const choices=people.filter(p=>p.id&&[p.id,p.label].includes(match[1]));
      if(choices.length===1)owner=choices[0].id;
    }
    return {owner,dueDate};
  }
  const conflictLabel='本段有相反的放量决定，请核对适用范围和当前有效的决定。';
  // Offer a reversible edit only for a complete decision and one timed
  // review. Do not move a condition by itself or overwrite an entered plan.
  function reviewParts(text,action){
    if(String(action||'').trim())return;
    const parts=split(text);
    if(parts.length!==2||parts[0].kind!=='decision'||parts[1].kind!=='action')return;
    const focus=globalThis.ProjectFocus;
    const rule=focus?.waitRule(parts[1].text);
    if(!focus?.analysisWatch([parts[0]])||!rule?.days&&!rule?.conditions?.some(c=>c==='consecutive'||c==='alternative'))return;
    return {decision:parts[0].text,action:parts[1].text};
  }
  return {split,reviewParts,nextStep,followDefaults,rolloutLimit,supplement,currentNotes,position,opposite,conflicts,conflictLabel};
})();

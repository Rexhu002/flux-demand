'use strict';
// Per-page rehearsal. No connector, workspace request or application token.
globalThis.FlowRehearsal=function({rows,save,today,readStatus,now=()=>new Date().toISOString()}){
  const entries=[],snapshots=new Map();
  const actor={subject:'Rex（演示）'};
  const {agentCurrent,agentValues,agentApply}=FlowAgentActions(arms=>{
    const ids=arms.flatMap(a=>a.sid.split(/[,，、]/).map(x=>x.trim()));
    if(ids.includes('')||new Set(ids).size!==ids.length)throw Error('分组 SID 为空或重复');
    if(arms.reduce((n,a)=>n+(a.share??0),0)>100.000001)throw Error('各组计划流量占比之和不能超过 100%');
  });
  const rowFor=id=>rows().find(r=>String(r.id)===id&&!r.archived&&r.visibility!=='private');
  function version(row){
    const key=JSON.stringify(row),old=snapshots.get(row.id);
    if(!old||old.key!==key)snapshots.set(row.id,{key,v:(old?.v||0)+1});
    return snapshots.get(row.id).v;
  }
  function view(s){
    const row=rowFor(s.demandId);
    if(!row)return null;
    const currentVersion=version(row);
    const status=s.status!=='pending'?s.status:s.expiresAt<=now()?'expired':s.demandVersion!==currentVersion?'stale':'pending';
    return {...s,status,currentVersion,current:agentCurrent(row,s.action),title:row.title};
  }
  function create(input,author,quote){
    const {target:{demandId},action}=input,row=rowFor(demandId),at=now();
    if(!row)throw Error('请选择可见的共享需求');
    const values=agentValues(input.values,action);
    agentApply(row,action,values,at);
    const id='demo-'+(entries.length+1);
    const item={id,demandId,action,values,demandVersion:version(row),before:agentCurrent(row,action),version:1,
      label:author?'如流 · 策略项目群（模拟）':'工作台演练',status:'pending',createdAt:at,
      expiresAt:new Date(Date.parse(at)+86400000).toISOString(),history:[],
      source:author?{kind:'message',authorRef:author,occurredAt:at,messageRef:id,quote}:{kind:'workspace',authorRef:actor.subject}};
    if(!author&&input.memory)item.source.memory={id:input.memory.id,version:input.memory.version};
    entries.unshift(item);
    return view(item);
  }
  const conflict=()=>{throw Object.assign(Error('状态依据已变化，请核对最新手记。未修改需求。'),{status:409});};
  async function checked(item){
    if(item.source.memory&&['pending','stale'].includes(item.status)){
      const reference={...item.source.memory,status:(item.history[0]?.values||item.values).state};
      item.memoryStatus=await readStatus?.(item.demandId,reference)?'current':'changed';
    }
    return item;
  }
  const messages=[
    ['陈昊','AD-1002 第1段 '+today+' 线上对照 流量改为70%；分层底价 流量改为30% 原因 缩小验证范围'],
    ['林可','AD-1001 第2段 '+today+' 策略 B SID改为B3 原因 切换新版排序分组'],
    ['周宁','AD-1009 状态改为暂停']
  ];
  for(const [author,text] of messages){
    const input=FlowProjectIntent(text);
    if(!input||!rowFor(input.target.demandId))continue;
    try{create(input,author,text);}catch{/* A different demo fixture may have no matching stage. */}
  }
  return async function request(route,body){
    const [path,query]=route.split('?'),params=new URLSearchParams(query);
    if(!body){
      if(path.startsWith('suggestions/')){
        const entry=entries.find(n=>path==='suggestions/'+n.id);
        if(!entry||!rowFor(entry.demandId))throw Error('建议已不可见');
        return checked(view(entry));
      }
      const pending=params.get('view')!=='history',counts={},filter=params.get('demandId');
      const times=params.has('statusAt')?new Set(params.get('statusAt').split(',')):null;
      const items=entries.map(view).filter(s=>s&&(!filter||s.demandId===filter)&&['pending','stale'].includes(s.status)===pending&&
        (!times||s.status==='approved'&&s.action==='demand.status'&&times.has(s.decidedAt)));
      const offset=((+params.get('page')||1)-1)*20;
      for(const s of items)counts[s.demandId]=(counts[s.demandId]||0)+1;
      if(params.get('view')==='counts'&&params.get('topics')==='1'){
        const topics={};
        for(const s of items){
          const item=topics[s.demandId]??={status:0,groups:0,schedule:0,stale:0,newest:'',updates:0};
          const k=s.action==='experiment.groups'?'groups':s.action==='demand.status'?'status':'schedule';
          item[k]++;item.stale+=Number(s.status==='stale');item.updates+=s.version;
          // Initial simulated items refer to the same rehearsal after reload.
          const at=s.source?.kind==='message'?today:s.createdAt;
          if(at>item.newest)item.newest=at;
        }
        return {items:[],topics,counts,count:items.length};
      }
      const page=items.slice(offset,offset+20);
      if(params.get('view')!=='counts')await Promise.all(page.map(checked));
      return {items:page,count:items.length,counts};
    }
    if(path==='suggestions'){
      if(!body.memory)return create(body);
      const {target:{demandId},memory}=body;
      if(body.action!=='demand.status'||!await readStatus?.(demandId,{...memory,status:body.values.state}))conflict();
      if(entries.some(s=>s.demandId===demandId&&s.source.memory?.id===memory.id&&s.source.memory.version===memory.version&&
          s.status==='pending'&&s.expiresAt>now()))
        throw Object.assign(Error('这条手记已有建议，请先核对。'),{status:409});
      return {...create(body),memoryStatus:'current'};
    }
    const [,id,op]=path.split('/'),s=entries.find(s=>s.id===id),item=s&&view(s);
    if(!item||s.version!==body.version||!['pending','stale'].includes(item.status))throw Error('建议已处理或失效，请刷新列表');
    if(s.source.memory&&(op==='revise'||body.decision==='approve')){
      if((await checked(item)).memoryStatus!=='current')conflict();
      if(s.version!==body.version||s.status!=='pending'||view(s)?.currentVersion!==item.currentVersion)conflict();
    }
    const at=now(),row=rowFor(s.demandId);
    if(op==='revise'&&item.currentVersion===body.demandVersion){
      const values=agentValues(body.values,s.action);
      agentApply(row,s.action,values,at);
      s.history.push({at,by:actor.subject,version:s.version,before:s.before,values:s.values});
      Object.assign(s,{values,version:s.version+1,demandVersion:item.currentVersion,before:item.current});
    }else if(op==='decision'&&body.decision==='reject'){
      s.status='rejected';
    }else if(op==='decision'&&body.decision==='approve'&&item.status==='pending'){
      const next=agentApply(row,s.action,s.values,at,actor,s.label);
      await save(rows().map(r=>r===row?next:r));
      s.resultVersion=version(next);s.status='approved';
    }else throw Error('需求已变更，请重新核对');
    if(op==='decision')Object.assign(s,{decidedAt:at,decidedBy:actor.subject});
    return checked(view(s));
  };
};

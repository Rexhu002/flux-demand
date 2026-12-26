'use strict';
globalThis.FlowMemoryStore=(()=>{
  function seed(row){
    if(row.visibility==='private')return [];
    if(row.id===1005||row.id===1008){
      const at=row.updated||row.created;
      const samples=row.id===1005?[
        ['decision','open','先按素材分层核对覆盖，等分区补齐再讨论扩量。',''],
        ['blocker','resolved','素材分层回传延迟，部分版位缺日期。','按版位核对分区水位，补齐后再比较共同完整日。'],
        ['hypothesis','refuted','素材分层差异能完全解释组间变化。','在相同覆盖范围复查，组间差异仍在，原因待查。']
      ]:[
        ['hypothesis','supported','分组覆盖不同会影响观察到的方向。','只取两组覆盖一致的完整日后，原来的方向发生变化。']
      ];
      return samples.flatMap(([kind,state,text,result],i)=>{
        const n={id:'sample-'+row.id+'-'+i,kind,version:1,op:'add',text,result:'',state:'open',at:row.created,
          seq:i*2+1,personal:false,mine:true,segment:1,recordedSegment:1,created:row.created,
          author:row.owner+'（模拟）',by:row.owner+'（模拟）',demandVersion:'demo'};
        return state==='open'?[n]:[n,{...n,at,op:'verify',version:2,seq:n.seq+1,state,result}];
      });
    }
    if(row.id!==1001)return [];
    const loadedAt=row.logs?.[0]?.at||row.created;
    const entries=[
      ['decision','先保留基线和两组策略，核对完整日覆盖后再讨论放量。','sample-plan'],
      ['hypothesis','怀疑策略 C 的深转化变化与素材组合有关，等数据齐全后复核。','sample-review']
    ];
    return entries.map(([kind,text,id],i)=>({
      seq:i+1,mine:true,op:'add',version:1,kind,id:'sample-note-'+i,text,state:'open',result:'',
      author:'林可（模拟）',by:'林可（模拟）',at:i?loadedAt:row.created,created:i?loadedAt:row.created,
      segment:i?2:1,personal:false,doc:{id,version:1},demandVersion:'demo'
    }));
  }
  function open(row){
    const key=ProjectSpace.userKey(),storageKey=key+'/memory/'+row.id;
    const current=()=>key===ProjectSpace.userKey()&&!workspaceState.access?.restricted&&rows.includes(row);
    const expected=demoMode?'demo':workspaceState.access?.demandVersions?.[row.id];
    const check=()=>{
      if(!current())throw Error('当前项目或账号已变化，请重新进入项目。');
    };
    async function network(params,body){
      check();
      const url=new URL('/api/project-memory',location.origin);
      url.search=new URLSearchParams({...params,id:row.id,company:companyId});
      const response=await fetch(url,{credentials:'same-origin',cache:'no-store',...(body?{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
      const result=await response.json().catch(()=>null);
      check();
      if(!response.ok||!result)throw Object.assign(Error(result?.error||'项目记忆暂时不可用，请重试。'),{status:response.status});
      return result;
    }
    function localEvents(){
      const raw=localStorage.getItem(storageKey);
      if(raw===null)return seed(row);
      const events=JSON.parse(raw);
      if(!Array.isArray(events)||events.some(n=>!n||!FlowMemory.validId(n.id)||!Object.hasOwn(FlowMemory.kinds,n.kind)||
          !Object.hasOwn(FlowMemory.states,n.state)||!Number.isSafeInteger(n.version)||!Number.isSafeInteger(n.seq)||
          !Object.hasOwn(FlowMemory.operations,n.op)||typeof n.text!=='string'))throw Error('本机记录读取失败，未覆盖原数据。');
      return events;
    }
    function localPage({before,limit=40,history,revision,thread,version,kind,state,segment,q,withdrawn,view,document:docId,export:exporting,threads,feedback,topic,origin,stage,shared,work,from,through,skip=0}){
      if(shared&&row.visibility==='private')throw Error('仅可查阅共享项目。');
      const events=localEvents(),all=FlowMemory.latest(shared?events.filter(n=>!n.personal):events);
      const latest=['signals','overview'].includes(view)?all.filter(n=>!!n.personal===(row.visibility==='private')):all;
      const marker=exporting||shared||view==='overview'?{cutoff:latest[0]?.seq||0}:{};
      const ranged=from!==undefined||through!==undefined;
      if(ranged&&(view!=='overview'||!FlowMemory.savedRange(from,through)||!Number.isInteger(skip)||skip<0||skip>999999))
        throw Error('请核对保存日期。');
      if(view==='capture'){
        const personal=row.visibility==='private';
        const anchor=latest.find(n=>n.id===thread&&n.version===version&&n.state!=='withdrawn'&&!!n.personal===personal);
        if(!anchor?.capture)throw Error('记录已变化，请重新核对。');
        const items=latest.filter(n=>n.capture?.id===anchor.capture.id&&!!n.personal===personal&&n.state!=='withdrawn')
          .sort((a,b)=>a.capture.part-b.capture.part);
        return {items,personal,version:'demo'};
      }
      if(view==='versions'){
        const ids=new Set(threads?.split(',')),tasks=new Set(feedback?.split(','));
        const personal=row.visibility==='private';
        const items=latest.filter(n=>ids.has(n.id)).map(({id,version,state})=>({id,version,state}));
        const all=personal||!tasks.size&&!work?[]:feedbackRecords().filter(f=>f.demandId===row.id);
        return {version:'demo',personal,archived:!!row.archived,...marker,items,
          ...(work&&shared?{workMark:FlowMemory.workMark(all)}:{}),
          feedback:all.filter(f=>tasks.has(f.id)).map(({id,status,updatedAt})=>({id,status,updatedAt}))};
      }
      if(revision){
        const head=latest.find(e=>e.id===history);
        return {items:events.filter(e=>e.id===history&&e.version===revision),heads:[],next:null,
          edition:{revision,latest:head?.version??null,state:head?.state??null},
          version:'demo',archived:!!row.archived,personal:row.visibility==='private'};
      }
      if(view==='lessons')return {demand:row.id,version:'demo',...FlowMemory.lessons(latest)};
      if(view==='extracts'){
        const doc=ProjectWriter.docs(row).find(d=>d.id===docId&&!d.archived);
        if(!doc)throw Error('文档不存在或已归档。');
        const personal=row.visibility==='private';
        const roots=new Map(events.filter(n=>n.version===1&&n.origin?.kind==='document'&&!!n.personal===personal).map(n=>[n.id,n]));
        const items=FlowExtract.summary(doc,latest.filter(n=>!!n.personal===personal)
          .map(n=>n.previousDecision?{...n,initialExcerpt:roots.get(n.id)}:n));
        return {items,version:'demo',docVersion:doc.version,
          ...FlowMatches.documentLinks(FlowExtract.items(doc),doc.basis?.segment,FlowMatches.index(latest,personal),items)};
      }
      let list=history?events.filter(e=>e.id===history).reverse():latest.filter(e=>
        (e.state==='withdrawn')===(withdrawn==='1')&&(!kind||kind===e.kind)&&
        (state==='reviewed'?['supported','refuted'].includes(e.state):!state||state===e.state)&&
        (!segment||(e.segment||e.verificationRef?.segment)===Number(segment))&&
        (!q||(e.text+'\n'+e.result+'\n'+(e.reason||'')).toLowerCase().includes(q.toLowerCase())));
      if(view==='story'){
        const active=new Set(list.map(n=>n.id));
        const former=new Set(events.filter(n=>n.op==='supersede'&&active.has(n.id)).map(n=>n.id+'/'+(n.version-1)));
        const old=events.filter(n=>n.kind==='decision'&&n.state==='open'&&former.has(n.id+'/'+n.version));
        const heads=new Map(list.map(n=>[n.id,n.version]));
        list=list.concat(old.map(n=>({...n,replacedBy:n.version+1,headVersion:heads.get(n.id)}))).sort((a,b)=>b.seq-a.seq);
        if(topic||origin||stage)list=list.filter(n=>FlowStory.candidate(n,{topic,origin,stage}));
      }
      if(ranged)list=list.filter(e=>{
        const date=FlowStory.time(e.at).slice(0,10);
        return date>=from&&date<=through;
      }).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)||b.seq-a.seq).slice(skip);
      if(before)list=list.filter(e=>e.seq<before);
      const heads=ranged||exporting||view==='story'||history||before||q||kind||segment||withdrawn==='1'?[]:Object.keys(FlowMemory.kinds).flatMap(k=>{
        const items=latest.filter(e=>e.kind===k&&e.state==='open');
        return items.length?[{...items[0],count:items.length}]:[];
      });
      const includePair=list.length>limit&&!ranged&&!exporting&&view!=='story'&&!history&&!before&&!q&&!segment&&withdrawn!=='1'&&
        (!kind||kind==='decision'&&(!state||state==='open'));
      return {...(includePair?ProjectSense.supplement(latest,hasLinkedExperiment(row)?activeSegment(row).number:null,row.visibility==='private'):{}),
        items:list.slice(0,limit),next:list.length>limit?(ranged?skip+limit:list[limit-1].seq):null,heads,
        ...marker,...(ranged?{from,through,skip}:{}),
        version:'demo',archived:!!row.archived,personal:row.visibility==='private'};
    }
    const load=async(params={})=>{
      check();return demoMode?localPage(params):network(params);
    };
    function commit(c,origin,sourceSegment,source){
      check();
      const events=localEvents(),prior=FlowMemory.latest(events).find(e=>e.id===c.id);
      const dup=events.find(e=>e.eventId===c.eventId);
      if(dup){
        if(c.op!=='capture')return {item:dup,replayed:true};
        const items=events.filter(n=>n.version===1&&n.capture?.id===c.eventId);
        if(items.length!==c.parts.length||items.some((n,i)=>n.text!==c.parts[i].text||n.kind!==c.parts[i].kind||n.via!==c.via||n.analysisReceipt!==c.analysisReceipt))
          throw Error('记录已变化，请重新查看。');
        return {items,replayed:true};
      }
      if(row.archived)throw Error('已归档项目不能更新记录。');
      if(c.op==='capture'){
        if(c.analysisReceipt&&(row.state!=='实验中'||!ProjectBrief.demoCurrent(row,c.analysisReceipt)))
          throw Object.assign(Error('本机模拟数据已变化，请重新核对。'),{status:409});
        // Use the same per-project lock as ordinary saves and a single write.
        const added=FlowMemory.capture(c,{watchKey:ProjectFocus.watchKey(row),author:workspaceState.access?.viewer?.name||'演示访客',at:new Date().toISOString(),
          segment:hasLinkedExperiment(row)?activeSegment(row).number:null,personal:row.visibility==='private'},activityUuid);
        const items=added.map((n,i)=>({...n,mine:true,eventId:n.id,seq:(events.at(-1)?.seq||0)+i+1}));
        try{localStorage.setItem(storageKey,JSON.stringify([...events,...items]));}
        catch{throw Error('未能保存分项，输入已保留。请检查本机存储空间。');}
        return {items};
      }
      if(origin&&c.op==='supersede'&&!FlowMemory.replacementAllowed(source,prior,hasLinkedExperiment(row)?activeSegment(row).number:null))
        throw Error('来源或原决定已变化，请重新核对。');
      if(origin&&c.op==='verify'){
        const current=hasLinkedExperiment(row)?activeSegment(row).number:null;
        if(!FlowRecovery.eligible(source,prior,current)||!FlowRecovery.eligible({...source,text:c.result},prior,current))
          throw Error('来源或原阻塞已变化，请重新核对。');
      }
      const item=FlowMemory.evolve(prior,c,{author:workspaceState.access?.viewer?.name||'演示访客',at:new Date().toISOString(),
        watchKey:ProjectFocus.watchKey(row),docs:ProjectWriter.docs(row),refs:c.reference?demandReferences(row):[],
        segment:hasLinkedExperiment(row)?activeSegment(row).number:null,personal:row.visibility==='private'});
      Object.assign(item,{mine:true,eventId:c.eventId,seq:(events.at(-1)?.seq||0)+1});
      if(origin&&c.op==='verify')item.verificationOrigin=origin;
      else if(origin){item.origin=origin;item.segment=sourceSegment??null;}
      if(c.extractLine){
        const live=new Set(FlowMemory.latest(events).filter(n=>n.state!=='withdrawn'&&!!n.personal===item.personal).map(n=>n.id));
        if(events.some(n=>n.version===1&&live.has(n.id)&&FlowExtract.same(n.origin,item.origin)))
          throw Error('这条原文已被收录，请查看现有手记。');
      }
      try{localStorage.setItem(storageKey,JSON.stringify([...events,item]));}
      catch{throw Error('浏览器未能保存记录，输入已保留。请检查本机存储空间。');}
      for(const link of [item.doc,item.verificationDoc].filter(Boolean))try{
        globalThis.ProjectEditions?.simulate(row,ProjectWriter.docs(row).find(d=>d.id===link.id),link.version);
      }
      catch{toast('手记已保存，本机空间不足，未能固定原文。');}
      return {item};
    }
    const retry=new Map();
    async function save(values){
      check();
      if(workspaceState.access?.publicReadOnly||row.archived)throw Error('项目只读');
      if(!expected)throw Error('请刷新页面，重新读取当前项目版本。');
      const body=JSON.stringify(values);
      const c=FlowMemory.command({...values,demandVersion:expected,eventId:retry.get(body)||activityUuid()});
      retry.set(body,c.eventId);
      const res=demoMode?await (navigator.locks?navigator.locks.request(storageKey,()=>commit(c)):commit(c)):await network({},c);
      retry.delete(body);
      ProjectSync.announce(key,row.id);
      return c.op==='capture'?res.items:res.item;
    }
    async function simulate(item,decision){
      check();
      if(!demoMode||workspaceState.access?.publicReadOnly||row.visibility==='private')throw Error('当前项目不支持演练。');
      if(decision.replacement&&(decision.kind!=='decision'||decision.resolution))throw Error('请选择一条有效的原决定。');
      const action=decision.replacement?FlowMemory.replacementCommand(decision.replacement,decision.text):
        decision.resolution?FlowRecovery.command(decision.resolution,decision.text):
        {op:'add',kind:decision.kind,text:decision.text};
      const c=FlowMemory.command({...action,eventId:item.id,demandVersion:expected});
      const origin=FlowRecovery.source(item,decision);
      const write=()=>commit(c,origin,item.segment,item);
      const res=await (navigator.locks?navigator.locks.request(storageKey,write):write());
      return {memoryId:res.item.id,replayed:!!res.replayed};
    }
    async function companions(thread,version){
      const data=await load({view:'capture',thread,version});
      const anchor=data.items?.find(n=>n.id===thread&&n.version===version);
      if(!current()||!expected||data.version!==expected||data.personal!==(row.visibility==='private')||
        !anchor?.capture||data.items.length>6||data.items.some(n=>n.capture?.id!==anchor.capture.id||
          n.state==='withdrawn'||n.replacedBy||!!n.personal!==data.personal||n.segment!==anchor.segment))
        throw Error('同次记录已变化，请刷新后核对。');
      return data.items;
    }
    return {load,save,companions,key,current,storageKey,expected,simulate};
  }
  async function signals(list,signal){
    if(!list.length||workspaceState.access?.restricted)return {items:[],activity:[]};
    if(demoMode){
      const pages=await Promise.all(list.map(async row=>{
        try{
          const {heads,items,personal,version}=await open(row).load({view:'signals',limit:1});
          return {activity:{demand:row.id,personal,version,note:FlowMemory.pointer(items[0])},
            items:heads.filter(n=>['blocker','hypothesis'].includes(n.kind)).map(n=>({
              demand:row.id,kind:n.kind,count:n.count,sample:n.kind==='blocker'?n.text.slice(0,100):null}))};
        }catch{return null;}
      }));
      return {items:pages.flatMap(p=>p?.items||[]),activity:pages.filter(Boolean).map(p=>p.activity)};
    }
    const url=new URL('/api/project-memory',location.origin);
    url.search=new URLSearchParams({view:'signals',activity:'1',ids:list.map(r=>r.id).join(','),company:companyId});
    const response=await fetch(url,{credentials:'same-origin',cache:'no-store',signal});
    if(!response.ok)throw Error('暂时无法读取项目提醒');
    return response.json();
  }
  async function brief(list,signal){
    if(!list.length||workspaceState.access?.restricted)return [];
    if(!demoMode){
      const url=new URL('/api/project-memory',location.origin);
      url.search=new URLSearchParams({view:'attention',brief:'1',ids:list.map(r=>r.id).join(','),company:companyId});
      const response=await fetch(url,{credentials:'same-origin',cache:'no-store',signal});
      if(!response.ok)throw Object.assign(Error('暂时无法核对简报'),{status:response.status});
      const data=await response.json();
      if(data.company!==companyId||!Array.isArray(data.projects))throw Error('简报空间或视图不匹配');
      return data.projects;
    }
    const feedback=feedbackRecords();
    return list.filter(row=>!row.archived&&row.visibility!=='private').map(row=>{
      try{
        const raw=localStorage.getItem(open(row).storageKey);
        const stage=activeSegment(row).number;
        const shared=FlowMemory.latest(raw==null?seed(row):JSON.parse(raw)).filter(n=>!n.personal&&n.state!=='withdrawn');
        const current=kind=>shared.find(n=>n.kind===kind&&n.state==='open'&&(!n.segment||n.segment===stage));
        return FlowMemory.brief(row.id,'demo',{note:shared[0],decision:current('decision'),blocker:current('blocker')},
          feedback.filter(f=>f.demandId===row.id));
      }catch{return {demand:row.id,error:true};}
    });
  }
  async function attention(list,signal,pending=[]){
    if(!list.length||workspaceState.access?.restricted)return [];
    if(demoMode)return list.map(row=>{
      try{
        const raw=localStorage.getItem(open(row).storageKey);
        const events=raw==null?seed(row):JSON.parse(raw);
        return {demand:row.id,version:'demo',...ProjectFocus.projectNotes(FlowMemory.latest(events),{
          segment:hasLinkedExperiment(row)?activeSegment(row).number:null,personal:row.visibility==='private',
          pending:pending.filter(f=>f.demandId===row.id)})};
      }catch{return {demand:row.id,error:true};}
    });
    const url=new URL('/api/project-memory',location.origin);
    url.search=new URLSearchParams({view:'attention',ids:list.map(r=>r.id).join(','),company:companyId});
    if(pending.length)url.searchParams.set('linked','1');
    const response=await fetch(url,{credentials:'same-origin',cache:'no-store',signal});
    if(!response.ok)throw Object.assign(Error('暂时无法读取项目提醒'),{status:response.status});
    return (await response.json()).projects;
  }
  async function lessons(row,list){
    const current=open(row);
    if(row.visibility==='private'||!current.current()||list.length>16)throw Error('请从可见的共享项目回查。');
    const shared=list.filter(r=>r!==row&&r.visibility!=='private'&&rows.includes(r));
    if(!shared.length)return [];
    const handles=new Map(shared.map(r=>[r.id,open(r)]));
    const data=demoMode?{version:'demo',projects:await Promise.all([...handles.values()].map(h=>h.load({view:'lessons'})))}:
      await current.load({view:'lessons',ids:[...handles.keys()].join(',')});
    if(!current.current()||!current.expected||data.version!==current.expected)
      throw Error('当前项目已更新，请刷新工作台后再次查找。');
    return data.projects.filter(p=>{
      const h=handles.get(p.demand);
      return h?.current()&&h.expected&&h.expected===p.version;
    });
  }
  return {open,signals,attention,brief,lessons};
})();

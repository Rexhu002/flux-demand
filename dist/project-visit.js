'use strict';
// An overview visit is a comparison point, never an assertion that a person
// read an item. Keep it separate from the explicit journal bookmark.
globalThis.ProjectVisit=(()=>{
  const bookmarks=ProjectReading,period='上次打开',suffix='/visits/v1',max=60,capacity=12;
  let session;
  function question(text){
    const s=String(text||'').trim().replace(/[\t ，,]/g,'').replace(/[。？！?!]+$/,'');
    if(s.length>74||/[\r\n]/.test(s))return false;
    return /^(?:请问|帮我看看|看看|查一下)?(?:自从|从|自|比|和|跟)?(?:我)?(?:上次|上回)(?:我)?(?:打开|进入|进来)(?:这个|本|该)?(?:项目|需求)?(?:的?概览)?(?:后|以后|以来|之后|至今|相比)?的?(?:都|又)?(?:发生了?|多了|新增了?|有了?|更新了?|改了)?(?:什么|哪些|啥|多少|什么样的)?(?:新|新的)?(?:记录|进展|变化|变动|更新|动态|改动|事情)(?:有哪些|了吗|呢|吗)?$/.test(s)||
      /^(?:我)?上次打开(?:项目|概览)?(?:后|以来)(?:改|更新|新增|发生|做)了(?:什么|啥)$/.test(s);
  }
  const eligible=row=>row&&row.visibility!=='private'&&bookmarks.available();
  const identity=row=>eligible(row)?ProjectSpace.userKey()+'/'+bookmarks.identity(row):'';
  const shelf=()=>{
    const all=ProjectSpace.read(suffix,[]);
    return Array.isArray(all)?all.slice(0,capacity):[];
  };
  function previous(row,items=shelf()){
    return items.find(entry=>bookmarks.valid(entry,row)&&entry.items.length<=max+3)||null;
  }
  function enter(row){
    const key=identity(row);
    if(!key){session=null;return;}
    if(session?.key!==key)session={key,prior:previous(row),saved:false};
  }
  function clear(){
    localStorage.removeItem(ProjectSpace.userKey()+suffix);
    session=null;
  }
  globalThis.addEventListener?.('storage',e=>{
    if(!session||e.newValue!==null||e.key!==null&&e.key!==ProjectSpace.userKey()+suffix)return;
    session.prior=null;session.saved=true;
    const button=document.querySelector('#project-space [data-v-visit]');
    if(button)button.hidden=true;
  });
  // Keep one reference across the project's tabs and data re-renders. Only
  // the next visit from elsewhere should advance the comparison.
  globalThis.addEventListener?.('hashchange',()=>{
    if(session&&!ProjectSpace.route(location.hash)?.[1])session=null;
  });
  function scope(row,page,{docs,feedback,refs,stage}){
    const notes=FlowMemory.latest([...page.items,...page.heads]).filter(n=>!n.personal);
    const tasks=new Map(feedback.filter(f=>f.demandId===row.id).map(f=>[f.id,f]));
    const ordered=ProjectRecent.feed(row,{notes,docs,feedback,refs});
    const events=ProjectPeriod.linesFor(ordered.slice(0,max),notes,tasks);
    // The current configuration is distinct from the log that might explain
    // it. Report only the present value. Do not infer a past status or date.
    const fact=(id,title,text,type)=>({group:'registered',title,text,source:{type,id}});
    const facts=[
      fact('state','项目状态',row.state||'未登记','history'),
      fact('plan','研发排期',row.planStart||row.planEnd?
        (row.planStart||'开始待定')+' 至 '+(row.planEnd||'结束待定'):'未排期','history'),
      fact('stage','实验分段',stage?'第 '+stage.number+' 段'+(stage.start?' · SID 切换 '+stage.start:''):'尚未关联实验','experiments')
    ];
    return {events:[...facts,...events],ordered,notice:!!page.next||ordered.length>max,tasks};
  }
  function data(row,page){
    return scope(row,page,{docs:ProjectWriter.docs(row),feedback:feedbackRecords(),refs:demandReferences(row),
      stage:hasLinkedExperiment(row)?activeSegment(row):null});
  }
  function describe(diff){
    const facts=diff.events.filter(e=>e.group==='registered'),n=diff.count-facts.length;
    const missing=!diff.partial&&diff.missing;
    return [facts.length&&facts.map(f=>f.title).join('、')+'有变动',n&&(diff.partial?'近期可见 ':'')+n+' 条记录有变化',
      missing&&diff.missing+' 条现在不可见'].filter(Boolean).join(' · ');
  }
  function receive(row,page,button){
    const view=data(row,page);
    if(!button||!session||session.key!==identity(row)||document.hidden||!button.isConnected)return view.ordered;
    const {prior}=session;
    if(!session.saved){
      const existing=shelf();
      // A different window may have completed a newer read in the meantime.
      if(JSON.stringify(previous(row,existing))===JSON.stringify(prior)){
        try{
          const value=bookmarks.create(row,view);
          const kept=existing.filter(old=>old&&old.project!==value.project).slice(0,capacity-1);
          localStorage.setItem(ProjectSpace.userKey()+suffix,JSON.stringify([value,...kept]));
        }catch{} // A denied preference write must not prevent project work.
      }
      session.saved=true;
    }
    const summary=prior?describe(bookmarks.compare(view,prior)):'';
    button.hidden=!summary;
    if(summary){
      button.querySelector('span').textContent=summary;
      button.title='与本机 '+FlowStory.time(prior.at).slice(0,16)+' 打开概览时对照，不含实时指标';
    }
    return view.ordered;
  }
  function build(row,page,view,point,day,cursor){
    const diff=bookmarks.compare(view,point);
    const mark=ProjectDocs.mark([point,day,page.version,page.cutoff,bookmarks.create(row,view,point.at).items]);
    if(cursor&&cursor.mark!==mark)return {title:'对照期间记录有变化',lines:[],period,
      review:{key:'上次打开后有哪些变化？',label:'重新查看'},notice:'请重新查看当前项目，避免拼接不同版本。'};
    const past=cursor?.past||[],size=ProjectPeriod.size,start=past.length*size;
    const lines=diff.events.slice(start,start+size).map(e=>({...e,
      title:(e.group==='registered'?'当前登记':e.delta)+' · '+e.title}));
    const more=start+lines.length<diff.count;
    const at=FlowStory.time(point.at).slice(0,16);
    const notice=[describe(diff)||'已对照的记录没有变化',
      (more||start)&&'第 '+(start+1)+'–'+(start+lines.length)+' 项，共 '+diff.count+' 项',
      diff.partial&&'只对照两次概览加载的近期记录，本次可见不代表刚刚发生',
      '按本机打开概览时的版本对照，不含实时指标。'].filter(Boolean).join(' · ');
    return {title:'与 '+at+' 的概览对照',period,lines,notice,day,paging:{past,mark,more,used:0},
      demandVersion:page.version,cutoff:page.cutoff,workMark:FlowMemory.workMark([...view.tasks.values()])};
  }
  async function read(row,store,cursor){
    const key=identity(row),unavailable=notice=>({title:'上次打开概览后',period,lines:[],notice});
    if(!key||!store.current())return unavailable('仅在可保存个人偏好的共享项目中提供对照。');
    const point=session?.key===key?session.prior:previous(row);
    if(!point)return unavailable('本机还没有上次概览的对照记录。可以先看本周回顾。');
    const page=await store.load({view:'overview',limit:40});
    if(!store.current()||identity(row)!==key||!store.expected||page.version!==store.expected||page.personal!==false||
       !Number.isSafeInteger(page.cutoff))throw Object.assign(Error('项目或权限已变化，请重新进入项目。'),{staleWorkspace:true});
    globalThis.MemoryPanel?.observe?.(row,page);
    return build(row,page,data(row,page),point,reportToday(),cursor);
  }
  return {question,enter,receive,scope,describe,build,read,clear};
})();

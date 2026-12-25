'use strict';
// A dated recap is a read of retained project records. No model invocation,
// new metric observation, unsaved draft, planned date or pending group item.
globalThis.ProjectPeriod=(()=>{
  const normalize=text=>String(text||'').trim().replace(/[ \t，,]/g,'').replace(/[。！!？?]+$/,'');
  const names={今日:'今天',昨日:'昨天',这周:'本周',这星期:'本周',上星期:'上周',本星期:'本周',这个月:'本月',上个月:'上月',这月:'本月'};
  function asksRecap(rest){
    const what=rest.replace(/^(?:我们)?(?:都|又|一共)?/,'');
    return /^(?:做|干|记录|记|更新|推进|改|完成|处理)了?(?:什么|些什么|哪些|啥|哪几件)(?:内容|事情|事|工作|记录)?$/.test(what)||
      /^(?:发生|有)了?(?:什么|些什么|哪些|啥|哪几项|多少|什么样的)(?:新|重要|新的|实际)?(?:更新|变化|进展|改动|变动|记录|进度|动态|事|事情)$/.test(what)||
      /^发生了?(?:什么|些什么|啥)$/.test(what)||
      /^(?:工作)?(?:记录|进展|进度|动态|回顾|更新|变化|变动)(?:如何|怎么样|有哪些|汇总|回顾|摘要)?$/.test(rest);
  }
  function request(text,short=false){
    if(!text||text.length>86||/[\n\r]/.test(text))return '';
    if(globalThis.ProjectVisit?.question(text))return '上次打开';
    let q=normalize(text);
    if(short)q=q.replace(/^(?:那么|那|再看看)/,'');
    else q=q.replace(/^(?:请问|请|麻烦)?(?:帮我|给我)?(?:看看|查看|看|查|整理|汇总|总结|回顾|列出|列)?(?:一下|下|一份)?/,'');
    const project=/^(?:这个|该|本|这条|当前)?(?:项目|需求)的?/;
    const match=/^(今天|今日|昨天|昨日|前天|本周|这周|上周|这星期|本星期|上星期|上月|本月|这个月|上个月|这月|上季度|本季度|今年|去年|(?:最近|近)(?:\d{1,3}|七|三|两|一)天)/.exec(q.replace(project,''));
    if(!match)return '';
    const rest=match.input.slice(match[0].length).replace(/^的/,'').replace(project,'').replace(/(?:呢|呀|啊|吗)$/,'');
    if(short?rest:!asksRecap(rest))return '';
    const key=match[1].replace(/^最近/,'近').replace(/[七三两一]/,v=>({七:'7',三:'3',两:'2',一:'1'})[v]);
    return names[key]||key;
  }
  function forProject(text,row){
    if(!row)return '';
    let value=text.trim().replace(/^AD-(\d+)[\s，,:：]*/i,(prefix,id)=>id===String(row.id)?'':prefix);
    if(row.title)for(const title of [row.title,row.title.split(' · ')[0]]){
      if(title.length>1&&value.startsWith(title)){value=value.slice(title.length).replace(/^[\s，,:：的]+/,'');break;}
    }
    return request(value)||request(text);
  }
  function range(key,today){
    if(!FlowMemory.savedRange(today,today))return null;
    const now=Date.parse(today),shift=n=>new Date(now+86400000*n).toISOString().slice(0,10);
    const monday=(new Date(now).getUTCDay()+6)%7;
    if(key==='今天')return {from:today,through:today};
    if(key==='昨天')return {from:shift(-1),through:shift(-1)};
    if(key==='前天')return {from:shift(-2),through:shift(-2)};
    if(key==='本月')return {from:today.slice(0,8)+'01',through:today};
    if(key==='上月'){
      const through=shift(-Number(today.slice(8)));
      return {from:through.slice(0,8)+'01',through};
    }
    if(key==='本周')return {from:shift(-monday),through:today};
    if(key==='上周')return {from:shift(-monday-7),through:shift(-monday-1)};
    if(/^近(?:[1-9]|[12]\d|3[01])天$/.test(key))return {from:shift(1-Number(key.slice(1,-1))),through:today};
    return null;
  }
  const groups={memory:'note',docs:'doc',experiments:'experiment',follow:'follow',history:'log'},size=6;
  // Each previous page contributes just its number of notes (0–6). Never
  // retain excerpts in a continuation or forward them as chat history.
  function move(text,answer){
    if(!answer?.period||!text||text.length>32)return;
    const period=request(text,true);
    if(period)return {period};
    const p=answer.paging;
    if(!p)return;
    const t=normalize(text).replace(/^(请|再|那)/,'');
    const older=/^(?:下一页|往前看看|看更早(?:的)?(?:记录)?|还有更多(?:记录)?吗|还有呢|更早的呢)$/.test(t);
    if(!older&&!/^(?:上一页|看较新(?:的)?(?:记录)?|回到上一页)$/.test(t))return;
    const past=older&&p.more?[...p.past,p.used]:older?p.past:p.past.slice(0,-1);
    return {period:answer.period,cursor:{past,mark:p.mark}};
  }
  const noteCount=past=>past.reduce((total,n)=>total+n,0);
  function linesFor(events,notes,tasks){
    const byId=new Map(notes.map(n=>[n.id,n]));
    return events.map(({label,stamp,source,preview,origin,ms})=>{
      const item=source.type==='memory'&&byId.get(source.id);
      const task=source.task==='feedback'&&tasks.get(source.id);
      return {group:groups[source.type],title:[label,origin].filter(Boolean).join(' · '),
        source:task?{...source,updatedAt:task.updatedAt,status:task.status}:source,
        local:stamp,at:new Date(ms).toISOString(),...(item?{item}:{}),
        text:FlowEvidence.clip(preview||'可在排期和操作记录中核对。',240)};
    });
  }
  function build(row,key,day,page,{docs,feedback,refs},cursor){
    const {from,through}=page;
    const notes=FlowMemory.latest(page.items);
    const tasks=new Map(feedback.filter(f=>f.demandId===row.id).map(f=>[f.id,f]));
    const ordered=ProjectRecent.feed(row,{notes,docs,feedback,refs}).filter(r=>{
      const date=r.stamp.slice(0,10);
      return date>=from&&date<=through;
    });
    const past=cursor?.past||[],offset=past.length*size;
    const mark=ProjectDocs.mark([row.id,day,from,through,page.version,page.cutoff,page.personal,
      ordered.filter(e=>e.source.type!=='memory')]);
    if(cursor&&mark!==cursor.mark)return {title:'这次回顾需要更新',period:key,lines:[],
      notice:'项目记录或日期有变化，请重新查看'+key+'的记录。',review:{key:key+'有什么进展？',label:'从最新记录开始'}};
    let skipOther=offset-noteCount(past);
    const events=ordered.filter(e=>e.source.type==='memory'||skipOther--<=0);
    const lines=linesFor(events.slice(0,size),notes,tasks);
    const date=from===through?from:from+' 至 '+through;
    const more=!!page.next||events.length>size,used=lines.filter(l=>l.group==='note').length;
    const part='第 '+(offset+1)+(lines.length>1?'–'+(offset+lines.length):'')+' 条';
    const count=!lines.length?'这段时间没有可见的新记录。':offset||more?
      '本页'+part+(page.next?'，还有更早的记录。':'，共 '+(offset+events.length)+' 条。'):'';
    const title=key+'项目记录 · '+date;
    return {title,period:key,paging:{past,mark,more,used},day,lines,cutoff:page.cutoff,workMark:FlowMemory.workMark([...tasks.values()]),
      demandVersion:page.version,privateOnly:!!page.personal,
      notice:count+'按北京时间保存或收录，仅看当前保留的版本。未确认消息和实时指标不计入。'};
  }
  async function read(row,key,store,cursor){
    if(key==='上次打开')return ProjectVisit.read(row,store,cursor);
    const day=reportToday(),dates=range(key,day);
    if(!dates)return {title:'请调整回顾范围',lines:[],notice:'可按日、周、月查看，也能查看最近 1 至 31 个自然日。'};
    const skip=cursor?noteCount(cursor.past):0;
    const page=await store.load({view:'overview',...dates,limit:size,...(skip?{skip}:{})});
    if(!store.current()||!store.expected||page.version!==store.expected||page.personal!==(row.visibility==='private'))
      throw Object.assign(Error('项目或权限已变化，请刷新后重新核对。'),{staleWorkspace:true});
    if(day!==reportToday()||page.from!==dates.from||page.through!==dates.through||(page.skip??0)!==skip||!Number.isSafeInteger(page.cutoff))
      throw Error('未能核对保存日期，请确认工作台版本后重新查阅。');
    globalThis.MemoryPanel?.observe?.(row,page);
    return build(row,key,day,page,{docs:ProjectWriter.docs(row),feedback:feedbackRecords(),refs:demandReferences(row)},cursor);
  }
  return {request,forProject,range,build,read,move,linesFor,size};
})();

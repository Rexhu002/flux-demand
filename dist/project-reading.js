'use strict';
// An explicit, per-reader checkpoint. Only compare the current, authorized
// projection. The bookmark is deliberately unable to reconstruct past text.
globalThis.ProjectReading=(()=>{
  const mark=x=>ProjectDocs.mark(x),maxItems=1024;
  const memo=new WeakMap();
  const identity=row=>mark([row.id,row.created||'',row.visibility==='private']);
  const suffix=row=>'/reading/v1/'+row.id;
  const key=row=>ProjectSpace.userKey()+suffix(row);
  const validStamp=x=>typeof x==='string'&&/^[0-9a-z]{1,8}(?:-[a-z0-9]{1,7}){2}$/.test(x);
  const available=()=>!workspaceState.access?.restricted&&(demoMode||!!workspaceState.access?.preferenceOwner);
  function valid(m,row){
    return m&&m.v===1&&m.project===identity(row)&&typeof m.at==='string'&&
      /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(m.at)&&Number.isFinite(Date.parse(m.at))&&
      typeof m.partial==='boolean'&&Array.isArray(m.items)&&m.items.length<=maxItems&&
      m.items.every(pair=>Array.isArray(pair)&&pair.length===2&&pair.every(validStamp));
  }
  function read(row){
    if(!available())return null;
    const m=ProjectSpace.read(suffix(row),null);
    return valid(m,row)?m:null;
  }
  function pair(e){
    const s=e.source,n=e.item;
    const type=e.group==='experiment'?(e.conclusion?'conclusion':e.decision?'decision':'switch'):e.reference?'ref':e.group;
    // The note's own sequence/version changes on correction or review. The
    // original message clock can be days earlier than its actual capture.
    if(n)return [mark(['note',n.id]),mark([n.version,n.seq,n.at])];
    if(type==='doc')return [mark(['doc',s.id]),mark([s.version,e.at])];
    const sub=s.id||(['start','created','conclusion','switch'].includes(type)?s.segment||0:e.at||'');
    return [mark([type,sub]),mark([s.version,e.at,e.text,e.title,e.effective])];
  }
  function scope(data){
    let result=memo.get(data.events);
    if(!result){
      // The timeline may show both the issue and its eventual resolution.
      // One changed thread should surface once here, at the resolution.
      let events=data.events.filter(e=>e.phase!=='issue'&&e.phase!=='former');
      const clipped=events.length>maxItems;
      if(clipped){
        const time=e=>String(e.item?.at||e.at||'');
        const newest=new Set([...events].sort((a,b)=>time(b).localeCompare(time(a))).slice(0,maxItems));
        events=events.filter(e=>newest.has(e));
      }
      result={events,items:events.map(pair),clipped};
      memo.set(data.events,result);
    }
    return {...result,partial:!!data.notice||result.clipped};
  }
  function create(row,data,at=new Date().toISOString()){
    if(data.failed)throw Error('部分记录未读取成功，请刷新后再标记。');
    if(!data.events.length)throw Error('暂无可标记的记录。');
    const {partial,items}=scope(data);
    return {v:1,at,project:identity(row),partial,items};
  }
  function replace(row,old,value){
    if(!available()||!rows.includes(row))throw Error('当前账号或项目已切换，请重新打开。');
    if(value&&!valid(value,row))throw Error('阅读位置无效，请刷新后再试。');
    if(JSON.stringify(old)!==JSON.stringify(read(row)))throw Error('阅读位置已在其他页面更新，请重新核对。');
    try{
      if(value)localStorage.setItem(key(row),JSON.stringify(value));
      else localStorage.removeItem(key(row));
    }catch{throw Error('浏览器未能保存阅读位置，原标记未变。');}
  }
  // A multiset prevents two legitimate entries with a common timestamp from
  // hiding one another. Reserve exact matches before pairing changed entries.
  function compare(data,point){
    if(!point)return {events:[],missing:0,count:0,partial:false};
    const old=new Map(),current=scope(data),entries=current.items;
    for(const [id,v] of point.items){
      let bucket=old.get(id);
      if(!bucket)old.set(id,bucket=new Map());
      bucket.set(v,(bucket.get(v)||0)+1);
    }
    const pending=[];
    let missing=point.items.length;
    entries.forEach(([id,v],index)=>{
      const bucket=old.get(id),n=bucket?.get(v);
      if(!n){pending.push(index);return;}
      if(n>1)bucket.set(v,n-1);else bucket.delete(v);
      missing--;
    });
    const events=pending.map(i=>{
      const bucket=old.get(entries[i][0]);
      const updated=!!bucket?.size;
      if(updated){
        const [v,n]=bucket.entries().next().value;
        if(n>1)bucket.set(v,n-1);else bucket.delete(v);
        missing--;
      }
      return {...current.events[i],delta:updated?'有更新':point.partial?'本次可见':'新记录'};
    });
    return {events,missing,count:events.length,partial:point.partial||current.partial};
  }
  function describe(point,result,brief=false){
    if(!point)return '还没标记阅读位置。在项目脉络点「看到这里」，下次可对照新增和更新。';
    return [brief?'标记于 '+FlowStory.time(point.at).slice(5,16):'对照 '+FlowStory.time(point.at).slice(0,16)+' 的阅读位置',
      result.partial&&(brief?'仅对照已加载范围':'只比对已加载的记录，最多 '+maxItems+' 条。新显示的内容可能早已存在'),
      result.missing&&!result.partial&&(brief?'另有 '+result.missing+' 条当前不可见':'上次有 '+result.missing+' 条记录当前不可见，可能已撤回或归档'),
      !brief&&'补录按原发生日排列，不含实时实验数值变化'].filter(Boolean).join(' · ');
  }
  function question(q){
    const t=String(q||'').trim().replace(/\s+/g,'');
    return /(?:上次|上回)(?:我)?(?:打开|查看|标记|读过|看到这里|看过|阅读|离开|看完|看到哪|看后|看了|之后)/.test(t)&&
      /[?？]|什么|哪些|多少|哪了|哪里|哪儿|看到哪|啥|怎么|有没有|如何|哪几|有变化吗|(?:之后|后)(?:的)?(?:更新|变化)$/.test(t);
  }
  return {available,key,valid,read,create,replace,compare,describe,question,identity};
})();

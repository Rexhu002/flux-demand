'use strict';
// A match is a reading aid, not proof of a duplicate event. Preserve case,
// signs, decimals, internal whitespace, identifiers and the type of statement.
globalThis.FlowMatches=(()=>{
  function text(value){
    if(typeof value!=='string')return '';
    const s=value.trim();
    let end=s.length;
    while(end&&(s[end-1]==='。'||s[end-1]===' '))end--;
    return s.slice(0,end);
  }
  function key(kind,s){
    const t=text(s);
    if(!Object.hasOwn(FlowMemory.kinds,kind)||t.length<4)return '';
    return kind+'\n'+t;
  }
  const stage=n=>Number.isSafeInteger(n)&&n>0?n:null;
  // Only index the last visible revision of a thread. The caller has already
  // applied authorization. Never match old private notes into a shared context.
  function index(notes,personal=false){
    const byText=new Map();
    for(const n of FlowMemory.latest(notes)){
      if(n.state==='withdrawn'||!!n.personal!==personal||!FlowMemory.validId(n.id))continue;
      const title=key(n.kind,n.text);
      if(!title)continue;
      const data={id:n.id,version:n.version,segment:stage(n.segment),at:n.at,kind:n.kind,state:n.state,
        source:FlowMemory.sourceName(n)||'手记'};
      let bucket=byText.get(title);
      if(!bucket)byText.set(title,bucket={first:data,segments:new Map()});
      if(!bucket.segments.has(data.segment))bucket.segments.set(data.segment,data);
    }
    return (kind,s,segment)=>{
      const value=byText.get(key(kind,s));
      return value?.segments.get(stage(segment))||value?.first||null;
    };
  }
  function documentLinks(clips,segment,find,linked){
    const active=new Set(linked.map(n=>n.line)),matches=[];
    for(const c of clips){
      if(active.has(c.line))continue;
      const related=find(c.intent,c.text,segment);
      if(related)matches.push({line:c.line,related});
    }
    return matches.length?{matches}:{};
  }
  return {text,key,index,documentLinks};
})();

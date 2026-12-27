import '../dist/project-docs.js';

// Native PRDs use the 方案 kind. This module only calculates a proposed change.
// Identity, authorization, timestamp, AI provenance and commit belong to the caller.
const operations={
  create:['title','body'],edit:['title','body'],rename:['title'],
  append:['text'],replace:['before','after'],archive:[],unarchive:[],restore:[]
};
function fail(status,message){throw Object.assign(Error(message),{status});}
const invalid=()=>fail(400,'请核对方案编号、版本、操作和正文。');
const conflict=()=>fail(409,'方案版本或归档状态已变化，请重新核对。');
function text(value,limit){
  if(typeof value!=='string'||value.length>limit||/[\0\ud800-\udfff]/u.test(value))invalid();
  return value;
}
function heading(value){
  const title=text(value,100).trim();
  if(!title||/[\r\n]/.test(title))invalid();
  return title;
}

function append(body,block){
  if(!block.trim())invalid();
  if(!body)return block;
  const eol=body.includes('\r\n')?'\r\n':'\n';
  const trailing=body.endsWith('\n')?(body.endsWith('\n\n')||body.endsWith('\n\r\n')?2:1):0;
  const leading=/^(?:\r?\n){2}/.test(block)?2:/^\r?\n/.test(block)?1:0;
  return body+eol.repeat(Math.max(0,2-trailing-leading))+block;
}

// One changed span, bounded independently on each side. Unlike a longest
// common subsequence this stays linear for large repetitive documents.
function difference(before,after){
  const a=before?before.split('\n'):[],b=after?after.split('\n'):[];
  let start=0,endA=a.length,endB=b.length;
  while(start<endA&&start<endB&&a[start]===b[start])start++;
  while(endA>start&&endB>start&&a[endA-1]===b[endB-1]){endA--;endB--;}
  const removed=a.slice(start,endA).join('\n'),added=b.slice(start,endB).join('\n');
  const clip=s=>s.length<=1500?s:s.slice(0,1500).replace(/[\ud800-\udbff]$/,'');
  return {line:start+1,removed:clip(removed),added:clip(added),removedLines:endA-start,
    addedLines:endB-start,truncated:removed.length>1500||added.length>1500};
}

export function planPrd(docs=[],change,{at,assistant}={}){
  const api=globalThis.ProjectDocs;
  if(!Array.isArray(docs)||!change||typeof change!=='object'||Array.isArray(change)||
    typeof at!=='string'||!Number.isFinite(Date.parse(at))||
    assistant!==undefined&&!['company','local'].includes(assistant))invalid();
  const {operation,id,version}=change;
  if(typeof operation!=='string'||!Object.hasOwn(operations,operation)||
    Object.keys(change).some(k=>!['id','version','operation',...operations[operation]].includes(k))||
    typeof id!=='string'||!/^[-a-zA-Z0-9_]{1,64}$/.test(id)||id==='new'||
    !Number.isSafeInteger(version)||(operation==='create'?version!==0:version<1))invalid();
  const current=docs.find(d=>d.id===id);
  if(operation==='create'){
    if(current)conflict();
  }else{
    if(current?.kind!=='方案')fail(404,'未找到可修改的项目方案。');
    if(current.version!==version||!!current.archived!==(operation==='unarchive'))conflict();
  }

  let next;
  if(operation==='archive'||operation==='unarchive'){
    // Keep the current edition and its predecessor, just like the web editor.
    next=docs.map(d=>d===current?{...d,archived:operation==='archive'}:d);
    try{api.validate(next);}catch(error){fail(400,error.message);}
  }else{
    let title=current?.title,body=current?.body;
    const limit=api.maxBody;
    if(operation==='create'||operation==='rename'||operation==='edit'&&Object.hasOwn(change,'title'))
      title=heading(change.title);
    if(operation==='create'||operation==='edit')body=text(change.body,limit);
    if(operation==='append')body=append(body,text(change.text,limit));
    if(operation==='replace'){
      const before=text(change.before,limit),after=text(change.after,limit);
      if(!before.trim())invalid();
      const i=body.indexOf(before);
      if(i<0||body.indexOf(before,i+1)!==-1)
        fail(409,'请提供正文中只出现一次的原文，必要时补上相邻段落。');
      body=body.slice(0,i)+after+body.slice(i+before.length);
    }
    if(operation==='restore'){
      const prior=current.previous;
      if(prior?.kind!=='方案')fail(409,'没有可恢复的上一版方案。');
      title=prior.title;body=prior.body;
      assistant=api.generated(prior)||undefined;
    }
    if(title===current?.title&&body===current?.body)fail(409,'方案内容未变化，无需新增版本。');
    if(current&&operation!=='restore'){
      const prior=api.generated(current);
      assistant=prior==='company'||assistant==='company'?'company':prior||assistant;
    }
    try{
      next=api.put(docs,{id,title,body,version,kind:'方案',assistant},at);
      // put preserves the old marker by default. The author of an exact
      // restoration is known, and company output outranks a local summary.
      const head=next.find(d=>d.id===id);
      if(assistant)head.assistant=assistant;
      else delete head.assistant;
      api.validate(next);
    }
    catch(error){fail(400,error.message);}
  }
  const result=next.find(d=>d.id===id);
  const preview={id,version:result.version,kind:result.kind,title:result.title,body:result.body,
    operation,archived:!!result.archived,previousVersion:version,previousTitle:current?.title??null,
    diff:difference(current?.body||'',result.body)};
  if(result.assistant)preview.assistant=result.assistant;
  return {docs:next,preview};
}

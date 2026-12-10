'use strict';

// The server and the local demo apply the same edit to the latest saved reference.
globalThis.FlowFollowup={
  append(row,edit,now=new Date().toISOString()){
    const fail=(message,status)=>{throw Object.assign(Error(message),{status});};
    if(!edit||typeof edit.key!=='string'||!/^[a-zA-Z0-9-]{1,80}$/.test(edit.key)||
       typeof edit.note!=='string'||!edit.note.trim()||edit.note.length>500||
       !['open','waiting','done'].includes(edit.state)||!['open','waiting','done'].includes(edit.expectedState))fail('跟进内容或状态无效',400);
    if(!row||row.archived||row.visibility==='private')fail('需求已不可用',404);
    const ref=row.reportReferences?.find(r=>r.id===edit.ref);
    if(!ref?.action)fail('跟进已移除，请重新打开核对',409);
    const {previous=[],notes=ref.result?[{at:ref.at,text:ref.result}]:[],...snapshot}=ref;
    const saved=notes.find(n=>n.key===edit.key);
    if(saved){
      if(saved.text!==edit.note.trim()||saved.requestedState!==edit.state)fail('跟进编号已用于其他内容',409);
      return row;
    }
    if(ref.owner!==edit.owner||ref.action!==edit.action)fail('跟进负责人或事项已更改，请重新打开核对',409);
    const current=ref.state||(ref.result?'done':'open');
    const changeState=edit.state!==edit.expectedState;
    if(changeState&&current!==edit.expectedState&&current!==edit.state)fail('跟进状态已变化，请核对后再更新',409);
    const note={key:edit.key,requestedState:edit.state,at:now,text:edit.note.trim()};
    const next={...ref,at:now,result:note.text,state:changeState?edit.state:current,previous:[...previous,snapshot],notes:[...notes,note]};
    return {...row,reportReferences:row.reportReferences.map(r=>r===ref?next:r)};
  }
};

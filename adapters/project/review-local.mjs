// Opt-in, single-reader Node host. Only signed local progress is stored.
// The workspace database, app token and project content are never written here.
import {closeSync,linkSync,lstatSync,mkdtempSync,openSync,rmSync} from 'node:fs';
import {join,isAbsolute} from 'node:path';
import {DatabaseSync} from 'node:sqlite';

function fail(cliCode,message){throw Object.assign(Error(message),{cliCode});}
function unavailable(){fail('INBOX_STORAGE','请在当前用户独占的本机目录保存进度，检查文件权限和完整性。');}
function conflict(){fail('INBOX_CONFLICT','另一进程已更新清单，请重新读取后再处理。');}

function location(directory,start,filename){
  if(typeof process.getuid!=='function'||typeof directory!=='string'||!isAbsolute(directory))unavailable();
  const owner=process.getuid();
  const privateToMe=s=>s?.uid===owner&&(s.mode&0o077)===0;
  const root=lstatSync(directory);
  if(!privateToMe(root)||!root.isDirectory())unavailable();
  const file=join(directory,filename);
  const fileInfo=lstatSync(file,{throwIfNoEntry:false});
  if(fileInfo){
    if(!fileInfo.isFile()||!privateToMe(fileInfo)||fileInfo.nlink!==1)unavailable();
    if(start)fail('INBOX_EXISTS','目录已有进度，直接读取即可。请勿自动重置。');
  }else if(!start)fail('INBOX_MISSING','缺少本地进度。首次使用请明确指定 --local --start。');
  return file;
}

function storage(run){
  try{return run();}
  catch(error){
    if(error.cliCode)throw error;
    if(error.code==='EEXIST')conflict();
    unavailable();
  }
}

function withStore(file,write,run){
  const db=new DatabaseSync(file,{readOnly:!write});
  try{
    db.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=2000;');
    return run(db);
  }finally{db.close();}
}

// No transaction spans the HTTP scan. A losing process must discard its
// proposed result, including a read racing a concurrent acknowledgement.
async function localProgress(directory,filename,maximum,start,read){
  const file=storage(()=>location(directory,start,filename));
  const old=start?null:storage(()=>withStore(file,false,db=>{
    const row=db.prepare('SELECT version,payload FROM progress WHERE id=1').get();
    if(!Number.isSafeInteger(row?.version)||row.version<1||typeof row.payload!=='string'||row.payload.length>maximum)unavailable();
    return {...row,state:JSON.parse(row.payload)};
  }));
  const {state,result}=await read(old?.state,old?.version);
  const data=JSON.stringify(state);
  if(typeof data!=='string'||data.length>maximum)unavailable();
  storage(()=>{
    if(start){
      // Install a complete file without ever replacing another reader's state.
      const temp=mkdtempSync(join(directory,'.start-')),staged=join(temp,'new.sqlite');
      try{
        closeSync(openSync(staged,'wx',0o600));
        withStore(staged,true,db=>{
          db.exec('CREATE TABLE progress (id INTEGER PRIMARY KEY CHECK(id=1), version INTEGER NOT NULL, payload TEXT NOT NULL)');
          db.prepare('INSERT INTO progress VALUES(1,1,?)').run(data);
        });
        linkSync(staged,file);
      }finally{rmSync(temp,{recursive:true,force:true});}
      return;
    }
    withStore(file,old.payload!==data,db=>{
      if(old.payload===data){
        if(!db.prepare('SELECT 1 FROM progress WHERE id=1 AND version=? AND payload=?').get(old.version,old.payload))conflict();
      }else{
        const change=db.prepare('UPDATE progress SET version=version+1,payload=? WHERE id=1 AND version=? AND payload=?')
          .run(data,old.version,old.payload);
        if(change.changes!==1)conflict();
      }
    });
  });
  return result;
}

export async function localInbox(client,directory,{start=false,action}={}){
  return localProgress(directory,'review-inbox-v1.sqlite',98304,start,async previous=>{
    const {state,...result}=await client.reviewInbox(start?{start:true}:{state:previous,...(action!==undefined?{action}:{})});
    return {state,result};
  });
}

// The two stores share the atomic file lifecycle only. A digest neither
// consumes a personal reminder nor grants the ability to open a receipt.
export async function localDigestPage(directory,page,start,read){
  if(!Number.isSafeInteger(page)||page<1||page>999999)fail('INVALID_ARGUMENT','请核对事项清单页码。');
  try{return await localProgress(directory,'digest-v1-'+page+'.sqlite',2*1024*1024,start,read);}
  catch(error){
    if(error.cliCode?.startsWith('INBOX_'))fail(error.cliCode.replace('INBOX_','DIGEST_'),error.message);
    throw error;
  }
}

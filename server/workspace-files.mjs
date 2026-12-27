// Only the authenticated caller supplies scope. Neither content nor metadata is
// part of the general workspace export, project documents or automatic model input.
const uploadMax=5*1024*1024,bodyMax=8*1024*1024,chunkChars=512*1024;
const fileHeaders={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'};
const fileReply=(data,status=200)=>Response.json(data,{status,headers:fileHeaders});
const fileError=(message,status=400)=>fileReply({error:message},status);
const fileMissing=()=>fileError('找不到文件或指定版本。',404);
const fileConflict=()=>fileError('文件已更新，请刷新后重试。',409);
const fileId=id=>typeof id==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id);
const fileVersion=n=>Number.isSafeInteger(n)&&n>0;
const fileScope=ctx=>typeof ctx?.company==='string'&&ctx.company&&typeof ctx.principal==='string'&&ctx.principal;
// workspaceContinuity supplies this fence from the verified server session.
// Direct database callers (e.g. offline fixtures) can also use an owner scope.
const fileAccess=ctx=>ctx.access??{sql:'1',args:[]};
const fileColumns='id,version,name,kind,size,sha256,created_at AS createdAt';
const fileDigest=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');

function encodeFile(bytes){
  // Each non-final slice must end on a multiple of three bytes.
  const slices=[];
  for(let i=0;i<bytes.length;i+=24576)slices.push(btoa(String.fromCharCode(...bytes.subarray(i,i+24576))));
  return slices.join('');
}
function decodeFile(base64){
  const binary=atob(base64),bytes=new Uint8Array(binary.length);
  for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
  return bytes;
}

async function fileBody(request){
  if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')
    return fileError('请使用 JSON 上传文件。',415);
  const tooLarge=()=>fileError('文件请求过大。',413);
  if(Number(request.headers.get('content-length'))>bodyMax)return tooLarge();
  const reader=request.body?.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
  let size=0,raw='';
  try{
    while(reader){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>bodyMax){await reader.cancel();return tooLarge();}
      raw+=decoder.decode(value,{stream:true});
    }
    const body=JSON.parse(raw+decoder.decode());
    if(body&&typeof body==='object'&&!Array.isArray(body))return body;
  }catch{/* Only expose a bounded error. */}
  return fileError('请检查文件请求。');
}

async function fileList(db,ctx,params,id){
  const {company,principal}=ctx,access=fileAccess(ctx);
  const limit=params.get('limit')??'50',offset=params.get('offset')??'0',q=params.get('q')?.trim()||'';
  if(!/^[1-9]\d?$|^100$/.test(limit)||!/^\d{1,9}$/.test(offset)||q.length>160)return fileError('请检查搜索词或分页参数。');
  // The per-user quota bounds this scan to 500 small metadata rows. Apply the
  // filter after selecting the current version to avoid resurfacing old titles.
  const {results}=await db.prepare(`WITH files AS (SELECT ${fileColumns},max(version) OVER(PARTITION BY id) AS latestVersion
    FROM workspace_file_versions WHERE company=? AND principal=? AND (${access.sql}))
    SELECT * FROM files WHERE ${id?'id=?':'version=latestVersion'} AND instr(lower(name),lower(?))>0
    ORDER BY ${id?'version DESC':'createdAt DESC,id'}`).bind(company,principal,...access.args,...(id?[id]:[]),q).all();
  return fileReply({files:results.slice(+offset,+offset+(+limit)),total:results.length,limit:+limit,offset:+offset});
}

// Listing a conversation and checking citations must never load file bodies.
export async function workspaceFileInfo(db,ctx,ref){
  if(!fileScope(ctx)||!fileId(ref?.id)||!fileVersion(ref?.version))return null;
  const access=fileAccess(ctx);
  const {results}=await db.prepare(`WITH files AS (SELECT ${fileColumns},max(version) OVER() AS latestVersion
    FROM workspace_file_versions WHERE company=? AND principal=? AND id=? AND (${access.sql}))
    SELECT * FROM files WHERE version=?`).bind(ctx.company,ctx.principal,ref.id,...access.args,ref.version).all();
  return results[0]??null;
}

async function fileBytes(db,ctx,{id,version}){
  const {company,principal}=ctx,access=fileAccess(ctx);
  if(!fileId(id)||!fileVersion(version))return null;
  const {results}=await db.prepare(`WITH files AS (SELECT ${fileColumns},receipt,max(version) OVER() AS latestVersion
    FROM workspace_file_versions WHERE company=? AND principal=? AND id=? AND (${access.sql}))
    SELECT f.id,f.version,f.name,f.kind,f.size,f.sha256,f.createdAt,f.latestVersion,c.part,c.payload
    FROM files f JOIN workspace_file_chunks c ON c.receipt=f.receipt WHERE f.version=? ORDER BY c.part`)
    .bind(company,principal,id,...access.args,version).all();
  if(!results.length)return null;
  const {part,payload,...file}=results[0];
  const bytes=decodeFile(results.map(r=>r.payload).join(''));
  if(bytes.byteLength!==file.size||await fileDigest(bytes)!==file.sha256)throw new Error('文件版本校验失败');
  return {file,bytes};
}

// Only decoded, approved text types get a bounded preview. Binary files can
// still be pinned and downloaded. Reading a preview is not consent to send it.
export async function readWorkspaceFile(db,ctx,ref){
  if(!fileScope(ctx)||!ref)return null;
  const content=await fileBytes(db,ctx,ref);
  if(!content)return null;
  const {file,bytes}=content;
  if(/\.(txt|md|markdown|csv|tsv|json)$/i.test(file.name)){
    let text;
    try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{return file;}
    if(!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)){
      const start=Array.from(text.slice(0,24002)).slice(0,12000).join('');
      file.text=start;file.textTruncated=start.length<text.length;
    }
  }
  return file;
}

async function getFile(request,db,ctx){
  const params=new URL(request.url).searchParams,id=params.get('id'),view=params.get('view');
  if(id!==null&&!fileId(id))return fileError('文件编号无效。');
  if(!view&&!params.has('version'))return fileList(db,ctx,params,id);
  const raw=params.get('version'),version=Number(raw);
  if(!id||!fileVersion(version)||String(version)!==raw)return fileError('请选择文件及确切版本。');
  if(!view){
    const file=await readWorkspaceFile(db,ctx,{id,version});
    return file?fileReply({file}):fileMissing();
  }
  if(view!=='download')return fileError('不支持的文件视图。');
  const content=await fileBytes(db,ctx,{id,version});
  if(!content)return fileMissing();
  const name=encodeURIComponent(content.file.name).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16));
  return new Response(content.bytes,{headers:{...fileHeaders,'Content-Type':'application/octet-stream',
    'Content-Disposition':"attachment; filename*=UTF-8''"+name,'Content-Security-Policy':"default-src 'none'; sandbox"}});
}

async function saveFile(db,ctx,body){
  const {company,principal}=ctx,access=fileAccess(ctx);
  const {op,name,kind='upload',baseVersion=0,id=crypto.randomUUID()}=body;
  const fields=op==='delete'?['op','id','baseVersion']:['op','id','baseVersion','kind','name','text','base64'];
  const updating=op==='delete'||Object.hasOwn(body,'id')||Object.hasOwn(body,'baseVersion');
  if(!['save','delete'].includes(op)||Object.keys(body).some(k=>!fields.includes(k))||
    (updating&&(!fileId(body.id)||!fileVersion(baseVersion))))return fileError('请核对文件操作、编号及版本。');
  const latest='SELECT coalesce(max(version),0) FROM workspace_file_versions WHERE company=? AND principal=? AND id=?';
  const key=[company,principal,id];
  if(updating){
    const {results:[row]}=await db.prepare('SELECT ('+latest+') AS version').bind(...key).all();
    if(!row.version)return fileMissing();
    if(row.version!==baseVersion)return fileConflict();
  }
  if(op==='delete'){
    const [deleted]=await db.batch([db.prepare(`DELETE FROM workspace_file_versions
      WHERE company=? AND principal=? AND id=? AND (${latest})=? AND (${access.sql})`).bind(...key,...key,baseVersion,...access.args)]);
    return deleted.meta.changes?fileReply({deleted:true}):fileConflict();
  }
  if(typeof name!=='string'||name!==name.trim()||!name||name.length>160||/^\.+$/.test(name)||
     /[\\/:\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(name)||!['draft','upload'].includes(kind))
    return fileError('请检查文件名与文件类型。');
  if(Object.hasOwn(body,'text')===Object.hasOwn(body,'base64'))return fileError('请提供一份文本或 Base64 文件。');
  let bytes,base64=body.base64;
  if(typeof body.text==='string'&&!/[\ud800-\udfff]/u.test(body.text)){
    bytes=new TextEncoder().encode(body.text);
  }else if(typeof base64==='string'&&base64.length%4===0&&/^[a-zA-Z0-9+/]+={0,2}$/.test(base64)){
    try{
      if(btoa(atob(base64.slice(-4)))!==base64.slice(-4))return fileError('文件编码无效。');
      bytes=decodeFile(base64);
    }catch{return fileError('文件编码无效。');}
  }
  if(!bytes?.length)return fileError('文件为空或编码无效。');
  if(bytes.length>uploadMax)return fileError('每个版本最多 5 MiB。',413);
  base64??=encodeFile(bytes);
  const receipt=crypto.randomUUID(),version=baseVersion+1;
  const file={id,version,name,kind,size:bytes.length,sha256:await fileDigest(bytes),createdAt:new Date().toISOString(),latestVersion:version};
  // CAS, space reservation and all chunks share one write transaction. If the
  // header loses the race, no chunk can be attached to the winner's version.
  const batch=[db.prepare(`INSERT INTO workspace_file_versions(company,principal,id,version,name,kind,size,sha256,created_at,receipt)
    SELECT ?,?,?,?,?,?,?,?,?,? WHERE (${latest})=? AND (${access.sql}) AND (
      SELECT count(*)<500 AND coalesce(sum(size),0)+?<=104857600 FROM workspace_file_versions
      WHERE company=? AND principal=?)`)
    .bind(...key,version,name,kind,file.size,file.sha256,file.createdAt,receipt,...key,baseVersion,...access.args,file.size,company,principal)];
  for(let start=0;start<base64.length;start+=chunkChars){
    batch.push(db.prepare(`INSERT INTO workspace_file_chunks(receipt,part,payload)
      SELECT receipt,?,? FROM workspace_file_versions WHERE receipt=?`)
      .bind(start/chunkChars,base64.slice(start,start+chunkChars),receipt));
  }
  const [saved]=await db.batch(batch);
  if(saved.meta.changes)return fileReply({file},201);
  const {results:[row]}=await db.prepare('SELECT ('+latest+') AS version').bind(...key).all();
  return row.version!==baseVersion?fileConflict():fileError('个人文件库已达到 100 MiB 或 500 个版本。',413);
}

export async function workspaceFiles(request,db,ctx){
  if(!fileScope(ctx))return fileError('请使用已授权的个人账号。',403);
  try{
    if(request.method==='GET')return await getFile(request,db,ctx);
    if(request.method!=='POST')return fileError('不支持的文件操作。',405);
    const body=await fileBody(request);
    return body instanceof Response?body:await saveFile(db,ctx,body);
  }catch{return fileError('文件服务暂不可用。',503);}
}

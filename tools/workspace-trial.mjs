// Only the temporary loopback service created by project-rehearsal.mjs.
// Keep UI observations independent from the SDK checks. No external model.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

async function localClient(root,url,password,signal){
  assert.match(url,/^http:\/\/127\.0\.0\.1:\d+$/);
  const authorization='Basic '+Buffer.from('owner:'+password).toString('base64');
  const fetcher=(path,init={})=>{
    assert.ok(path.startsWith('/api/workspace-'));
    return fetch(url+path,{...init,headers:{...init.headers,authorization},redirect:'error',
      signal:AbortSignal.any([signal,AbortSignal.timeout(15000)])});
  };
  const file=join(root,'adapters/workspace/client.mjs');
  const res=await fetcher('/api/workspace-client.mjs');
  if(!res.ok||!res.headers.get('content-type')?.startsWith('text/javascript')||
    !Buffer.from(await res.arrayBuffer()).equals(await readFile(file)))
    throw Error('本地后端未提供配套 Workspace 客户端，请检查 --backend 目录。');
  const {workspaceClient}=await import(pathToFileURL(file));
  const sdk=workspaceClient({fetcher});
  if(!sdk.reviewPrdAnalysis)throw Error('此场景需要 V3.4 或更新的 Workspace 后端。');
  return sdk;
}

export async function prepareTrial({root,url,password,signal,request,projectId}){
  const ws=await localClient(root,url,password,signal);
  const id='sample-ranking',spec={projectId,id};
  const load=async()=>{
    const {revision,records}=await request('/api/workspace');
    const row=records.demands.find(item=>item.id===projectId);
    assert.equal(row?.experimentArms?.[1]?.sid,'sample-t-'+projectId);
    return {revision,row};
  };
  const {row}=await load();
  const sid=row.experimentArms[1].sid;
  const original=row.sidDaily.filter(r=>r.sid===sid).sort((a,b)=>a.date.localeCompare(b.date));
  assert.equal(original.length,3);
  const selection={projectId,excluded:[original[1].date]};
  const edit=async(change,source)=>{
    const input={projectId,change:{id,...change},source};
    const {approval}=await ws.previewPrd(input);
    return ws.applyPrd({...input,approval,eventId:crypto.randomUUID(),confirmed:true});
  };
  const note='先不放量，复核线索有效率和未关联记录。';
  await edit({operation:'create',version:0,title:'推荐卡排序 · 验证方案',
    body:['## 业务目标','改善推荐卡排序，观察消耗与有效线索。','## 复核约定',note].join('\n')});
  const {version}=await edit({operation:'append',version:1},{type:'analysis',selection});
  const {file}=await ws.saveFile({name:'复核清单.md',kind:'draft',text:'只用于本次模拟。核查配对覆盖、排除日与未关联线索。'});
  const {thread}=await ws.createThread({title:'推荐卡排序 · 周会前复核',work:{
    projectIds:[projectId],documents:[{...spec,version}],files:[{id:file.id,version:file.version}],selection,
    draft:'这是个人草稿。消耗和线索质量需要分开说明。',nextStep:'先核对更新，再决定是否更新方案。'}});
  await ws.note({id:thread.id,revision:thread.revision,eventId:crypto.randomUUID(),question:note});
  const check=async()=>(await ws.checkPrdAnalyses({projectId})).items.find(item=>item.id===id);
  assert.equal((await check()).state,'current');

  // Modify a single simulated measurement. Replaying the same command must
  // never compound a correction or overwrite a different manual observation.
  async function correct(day){
    const {revision,row}=await load();
    const before=original[day];
    const sample=row.sidDaily.find(r=>r.date===before.date&&r.sid===sid&&r.placement===before.placement);
    const next=Number((before.spend+31.2).toFixed(2));
    if(sample?.spend===next)return;
    assert.equal(sample?.spend,before.spend);
    sample.spend=next;
    sample.updatedAt=new Date().toISOString();
    await request('/api/workspace',{revision,changes:[{c:'demands',k:String(projectId),v:row}]});
  }
  async function command(cmd){
    if(cmd==='amend'||cmd==='correct')await correct(cmd==='amend'?1:0);
    else if(cmd==='edit'){
      const current=(await ws.listPrds({projectId})).items.find(item=>item.id===id);
      if(!current||current.archived||current.version!==version)return '方案已变更，保留现有版本。';
      await edit({operation:'append',version,text:'模拟协作者补充了一条评审备注。'});
    }else if(cmd!=='proof')throw Error('未知演练指令。');
    const item=await check();
    if(!item)return '未找到原方案的引用，请查看当前版本。';
    const lines=['AD-'+projectId+' · 方案 v'+item.version+' · '+item.message];
    if(item.review){
      const {comparison}=await ws.reviewPrdAnalysis(item.review);
      for(const r of comparison.ranges)lines.push((r.range==='default'?'默认范围':'探索性筛选')+
        (r.changed?'有变化':'显示内容相同')+'\n'+r.after);
    }
    return lines.join('\n');
  }
  async function verify(){
    const resume=()=>ws.resumeThread({id:thread.id});
    const start=await resume();
    assert.equal(start.live.files[0].state,'current');
    assert.equal(start.live.documents[0].state,'current');
    assert.equal(start.turns[0].question,note);
    const read=async()=>ws.reviewPrdAnalysis((await check()).review);
    await command('amend');
    const first=await read();
    assert.deepEqual(first.comparison.ranges.map(x=>x.changed),[true,false]);
    await command('correct');
    await assert.rejects(ws.reviewPrdAnalysis(first.target),{status:409});
    const second=await read();
    const [all,filtered]=second.comparison.ranges;
    assert.match(all.after,/\+24\.00%/);
    assert.match(filtered.after,/\+19\.00%/);
    const change={operation:'refresh',id,version,priorVersion:version,reviewKey:second.target.reviewKey};
    const {approval}=await ws.previewPrd({projectId,change});
    await command('edit');
    await assert.rejects(ws.applyPrd({projectId,change,approval,confirmed:true,eventId:crypto.randomUUID()}),{status:409});
    const latest=await resume();
    assert.equal(latest.live.documents[0].state,'updated');
    assert.equal(latest.thread.work.draft,start.thread.work.draft);
    return '通过同源客户端、方案引用、两次订正、个人草稿和过期确认检查。';
  }
  return {command,verify,commands:['amend','correct','edit','proof'],help:[
    'amend    订正被排除日 '+original[1].date+' 的实验组消耗',
    'correct  订正纳入统计的 '+original[0].date+' 的实验组消耗',
    'edit     模拟另一窗口给初始方案 v2 追加一条备注',
    'proof    只读核对推荐卡方案的当前引用，不调用模型']};
}

// Local rehearsal only. No inherited settings, remote services, credentials or installed dependencies.
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {projectClient} from './client.mjs';
import {verifiedInfoflowReceiver} from '../infoflow/bridge.mjs';

export async function rehearseProject(visit,{fastReview=false,corrections=false,materials=false,extraApps=[]}={}){
  const dir=await mkdtemp(join(tmpdir(),'flowdesk-bridge-')),password=randomUUID(),token=randomUUID(),im=randomUUID();
  const reader=randomUUID(),proposer=randomUUID(),evidenceReader=randomUUID(),signals=randomUUID();
  const company='default',demandIds=['1001'],apps=[
    {id:'local',company,label:'本地分析助手',demandIds,token,actions:['project.context.read','project.sid.read','analysis.submit','memory.propose']},
    {id:'group',company,label:'项目群机器人',demandIds,token:im,actions:['memory.propose']},
    {id:'reader',company,label:'证据阅读',demandIds,token:reader,actions:['project.context.read','project.analysis.read','project.review.read']},
    {id:'signals',company,label:'事项索引',demandIds,token:signals,actions:['project.context.read'],optionalActions:['project.attention.read']},
    {id:'evidence-reader',company,label:'项目回查',demandIds,token:evidenceReader,decisionIndex:true,resumeIndex:true,
      actions:['project.context.read','project.memory.read','project.analysis.read','project.review.read','project.memory.lookup']},
    {id:'proposer',company,label:'建议草拟',demandIds,token:proposer,actions:['demand.status','schedule.update','experiment.groups']}];
  apps.push(...extraApps);
  const candidate=corrections?randomUUID():null;
  const preparer=materials?randomUUID():null;
  if(preparer)apps.push({id:'review-kit',company,label:'复核材料演练',demandIds,token:preparer,
    actions:['project.context.read','project.memory.read','project.review.read'],reviewMaterials:true});
  if(candidate)apps.push({id:'corrections',company,label:'模拟订正工具',demandIds,token:candidate,
    actions:['project.context.read','project.corrections.preview']});
  const app=spawn(process.execPath,['server/local.mjs'],{cwd:new URL('../../',import.meta.url),env:{
    DATA_DIR:dir,HOST:'127.0.0.1',PORT:'0',FLOWDESK_OWNER_PASSWORD:password,FLOWDESK_AGENT_CONNECTORS:JSON.stringify(apps),
    ...(corrections?{FLOWDESK_HISTORY_POLICY:JSON.stringify({default:{corrections:true}})}:{}),
    ...(fastReview?{FLOWDESK_REVIEW_INTERVAL_MS:'1000'}:{})}});
  try{
    const [ready]=await once(app.stdout,'data',{signal:AbortSignal.timeout(15000)});
    const url='http://'+String(ready).match(/127\.0\.0\.1:\d+/)[0];
    async function owner(path,body){
      const result=await fetch(url+path,{method:body?'POST':'GET',headers:{
        authorization:'Basic '+Buffer.from('owner:'+password).toString('base64'),'content-type':'application/json'},
        body:body?JSON.stringify(body):undefined,redirect:'error'});
      assert.equal(result.status,200,'登录用户请求失败 '+path);return result.json();
    }
    const now=Date.now(),day=d=>new Date(now+28800000+d*86400000).toISOString().slice(0,10);
    const row={id:1001,title:'推荐卡排序',owner:'',cat:'广告体验',priority:'P1 高',state:'实验中',analysisMetric:'deep',
      sidStart:day(-4),expStart:day(-3),sid:'B1,B2',placements:['推荐卡'],created:day(-7),updated:day(-4),logs:[],
      experimentArms:[{role:'control',name:'基线',sid:'A1,A2',share:60,strategy:'默认排序'},
        {role:'treatment',name:'策略 B',sid:'B1,B2',share:40,strategy:'调整排序'}]};
    const others=[{...row,id:1002,title:'搜索页卡片频控',state:'开发中',sid:'',sidStart:'',expStart:'',
      experimentArms:undefined,planEnd:day(1),projectDocs:[{id:'plan',kind:'方案',title:'频控策略评审',body:'测试项目',version:1,updated:new Date(now).toISOString()}]},
      {...row,id:1003,title:'预算分配策略',state:'待排期',sid:'',sidStart:'',expStart:'',experimentArms:undefined},
      {...row,id:1004,title:'私密样本',visibility:'private'}];
    await owner('/api/workspace',{revision:0,changes:[row,...others].map(v=>({c:'demands',k:String(v.id),v}))});
    const enable=(connector,enabled=true,generation='')=>owner('/api/agent/v1/connectors',{connector,enabled,generation});
    const client=projectClient({url,company,token});
    await assert.rejects(client.capabilities(),{status:401});
    for(const app of apps)await enable(app.id);
    assert.deepEqual((await client.capabilities()).actions,apps[0].actions);
    const list=await Array.fromAsync(client.projects());
    assert.deepEqual(list.map(i=>i.demandId),['1001']);
    const snapshot=await client.context(list[0].demandId),exp=snapshot.experiment;
    const [control,treatment]=exp.arms;
    assert.deepEqual(control.sids,['A1','A2']);assert.deepEqual(treatment.sids,['B1','B2']);
    console.log('PASS authorized project and current segment with a standalone client');
    const values=(a,b)=>({[control.id]:a,[treatment.id]:b});
    const result={schemaVersion:1,analysisId:'mock-1',demandId:snapshot.project.demandId,segment:exp.segment,configVersion:exp.configVersion,
      generatedAt:new Date(now).toISOString(),skill:{id:'lead-quality',version:'1.2'},question:{id:'quality',label:'线索有效率'},scope:{...exp.ordinary,placements:exp.placements,
        armIds:exp.arms.map(a=>a.id),aggregation:'sid_macro_mean'},
      provenance:{provider:'demo',jobRef:'sample-job',coverage:'complete',dataThrough:day(-1)},
      facts:[{key:'valid',label:'线索有效率',unit:'%',values:values(26.2,28.4)},
        {key:'valid',label:'线索有效率',aggregation:'pooled_weighted',unit:'%',values:values(26,28.1)}],
      qualityChecks:[{key:'missing',label:'未关联',value:3,unit:'条',status:'review'},
        {key:'conflict',label:'跨组冲突',value:0,unit:'条',status:'ok'}],
      inferences:['组间差异可能受线索来源结构影响。'],limitations:['3 条未关联线索未纳入有效率。'],
      recommendations:['先复查未关联记录，再对比两组来源结构。']};
    const wait={...result,analysisId:'mock-pending',facts:[],qualityChecks:[],inferences:[],limitations:['仅发现分区，还未确认写入。'],
      recommendations:['请等待数据补齐。'],provenance:{...result.provenance,coverage:'pending',dataThrough:null}};
    await client.analysis(snapshot,wait);
    const receipt=await client.analysis(snapshot,result);
    assert.equal((await client.analysis(snapshot,result)).id,receipt.id);
    const path='/api/agent/v1/analysis-results?ids=1001';
    assert.equal((await owner(path)).items[0].id,receipt.id);
    console.log('PASS received analysis, pending history and idempotent replay');
    const proposal=await client.observation({demandId:'1001',type:'comment',sourceId:'example-comment',version:'1',
      occurredAt:new Date(now).toISOString(),summary:'批注提到核实关联缺口，需负责人确认。'});
    assert.equal(proposal.status,'pending');
    const receive=verifiedInfoflowReceiver({url,company,token:im,botId:'77',groups:[{id:'90',senders:['31'],observations:true}]},fetch,()=>{});
    await receive({groupid:'90',message:{header:{fromuserid:'31',servertime:now,msgtype:'MIXED',messageid:'9007199254740993'},
      body:[{type:'AT',robotid:77},{type:'TEXT',content:'AD-1001 记阻塞 归因数据仍在复核'}]}});
    assert.equal((await owner('/api/agent/v1/observations?demandId=1001')).count,2);
    assert.equal((await owner('/api/workspace')).revision,1);
    console.log('PASS two separate pending inputs, no workspace write or actual IM');
    const inspector=projectClient({url,company,token:reader});
    const {items:[card]}=await inspector.questions('1001');
    assert.equal(card.status,'needs_review');assert.equal(card.attemptCount,2);
    assert.equal(card.latestValidResult,null);
    assert.equal((await inspector.evidence('1001',card.latestAttempt.id)).analysisId,result.analysisId);
    await assert.rejects(client.questions('1001'),{status:403});
    console.log('PASS independent analysis reader, scoped evidence and opt-in authorization');
    const inspection=await inspector.inspect('1001');
    assert.equal(inspection.attention.state,'scanned');
    assert.equal(inspection.attention.review,1);
    const pointer=inspection.attention.items[0];
    assert.equal(pointer.receipt,card.latestAttempt.id);
    const selected=await inspector.question('1001',pointer.receipt,pointer.key);
    assert.deepEqual(selected.items,[card]);
    assert.equal(inspection.leadEvidence.state,'unconfigured');
    assert.equal(inspection.references.state,'missing_grant');
    assert.equal(inspection.requiresHumanDecision,true);
    console.log('PASS project inspection, scoped question, unconfigured lead source and missing history grant');
    const index=projectClient({url,company,token:signals});
    const digest=await index.digest();
    assert.equal(digest.counts.affected,1);
    assert.equal(digest.projects[0].items[0].key,card.key);
    await assert.rejects(index.evidence('1001',pointer.receipt),{status:403});
    console.log('PASS read-only project signal digest with no permission for underlying results');
    await visit?.({url,password,owner,client,snapshot,result,apps:{token,reader,proposer,evidenceReader,signals,...(preparer?{preparer}:{}),...(candidate?{candidate}:{})}});
  }finally{
    if(app.exitCode===null&&app.signalCode===null){const exit=once(app,'close');app.kill();await exit;}
    await rm(dir,{recursive:true,force:true});
  }
}

// An optional, reproducible cold start. No context or note IDs are handed to
// the second client. The owner exists only in this temporary HTTP fixture.
async function rehearseResume({url,owner,apps,result:analysis}){
  const missing=analysis.qualityChecks.find(c=>c.key==='missing');
  assert.ok(missing.value>0);
  const id='1001',journal='/api/project-memory?id='+id;
  const {version:demandVersion}=await owner(journal+'&view=versions');
  const add=(kind,eventId,text)=>owner(journal,{op:'add',demandVersion,eventId,kind,text});
  await add('decision','hold','暂时保持原流量');
  await add('blocker','count','实际入组量待补齐');
  await add('action','recheck','核对 '+missing.value+' 条未关联线索');
  const {item}=await add('hypothesis','leads','两组线索均已完整匹配');
  await owner(journal,{op:'verify',demandVersion,eventId:'review',id:item.id,baseVersion:item.version,
    state:'refuted',result:'模拟分析仍有 '+missing.value+' 条未关联'});
  for(let i=1;i<=5;i++)await add('progress','progress-'+i,'同步进展 '+i);
  await add('progress','latest','已收到本段分析回执，等待核对归因');
  const fresh=projectClient({url,company:'default',token:apps.evidenceReader});
  assert.ok((await fresh.context(id)).memory.every(n=>n.kind==='progress'));
  const result=await fresh.resume(id);
  assert.equal(result.total,5);
  const labels={decision:'决定',blocker:'阻塞',action:'待办',refuted:'未获支持的假设',progress:'最近进展'};
  console.log('模拟项目 '+result.title+' · '+result.projectState+' · 第 '+result.segment+' 段');
  for(const n of result.items){
    assert.ok(labels[n.category]&&n.state==='recorded');
    console.log(labels[n.category]+'　'+n.text+(n.result?'。'+n.result:''));
  }
  console.log('PASS 仅用项目编号找回记录。未改变实验配置或实际投放。');
}
// Only the disposable fixture simulates the reviewer. The real CLI has no
// approval command. The second reader has no access to pending excerpts.
async function rehearseCapture({url,owner,client:writer,apps,result}){
  const id='1001',project=()=>projectClient({url,company:'default',token:apps.evidenceReader}).resume(id);
  const missing=result.qualityChecks.find(c=>c.key==='missing').value;
  const inbox=()=>owner('/api/agent/v1/observations?demandId='+id);
  const before=await project(),start=await inbox();
  const proposal=await writer.prepareCapture(id,{demandId:id,type:'analysis',notes:[
    '只留在本机的草稿',
    '风险：仍有 '+missing+' 条未关联线索，可能影响有效率比较',
    '下一步：按版位再核对'
  ].join('\n')});
  assert.deepEqual(await inbox(),start);
  console.log('模拟项目 '+proposal.title+' · 第 '+proposal.segment+' 段');
  console.log('本地预览',Object.values(proposal.parts).join(' / '));
  const sent=await writer.submitCapture(id,proposal);
  assert.deepEqual(await writer.submitCapture(id,proposal),sent);
  assert.deepEqual(await project(),before);
  const pending=await inbox();
  assert.equal(pending.count,start.count+2);
  assert.ok(!JSON.stringify(pending).includes('只留在本机'));
  console.log('发送两次只新增 2 条待收录。共享记忆未变化。');
  for(const {slot,id:ticket} of sent.items){
    const {demandVersion}=pending.items.find(n=>n.id===ticket);
    const change=slot==='risk'?{decision:'accept',kind:'hypothesis',text:'先核对 '+missing+' 条未关联线索的影响'}:{decision:'ignore'};
    await owner('/api/agent/v1/observations/'+ticket+'/decision',{demandVersion,...change});
  }
  const checked=await writer.captureStatus(id,sent.ref);
  assert.deepEqual(checked.items.map(i=>i.status),['accepted','ignored']);
  assert.equal((await inbox()).count,start.count);
  assert.equal((await owner('/api/workspace')).revision,1);
  const next=await project(),found=next.items.find(i=>i.capture?.tag===checked.tag);
  assert.equal(next.counts.decision,0);
  assert.equal(found?.category,'hypothesis');
  assert.equal(found.generated,true);
  assert.equal(found.capture.editedAtIntake,true);
  assert.equal(found.text,'先核对 '+missing+' 条未关联线索的影响');
  assert.doesNotMatch(JSON.stringify(next),/按版位再核对|可能影响有效率比较/);
  console.log('管理员改写收录 1 条，忽略 1 条。');
  console.log('换客户端只给编号，读到 AI 待验证假设「'+found.text+'」。');
  console.log('PASS 未创建正式决定，未修改实验或流量。');
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  if(process.argv.includes('--exchange')){
    const {exchangeDemo}=await import('./exchange-demo.mjs');
    await exchangeDemo(rehearseProject);
  }else await rehearseProject(process.argv.includes('--capture')?rehearseCapture:process.argv.includes('--resume')?rehearseResume:undefined);
}

import test from 'node:test';
import assert from 'node:assert/strict';
import {agentApi} from '../server/agent.mjs';
import {projectClient} from '../adapters/project/client.mjs';
import {experiment,day,json} from './review-fixture.mjs';
import {setup,registry,later} from './review-directory.mjs';

const selection=(...ids)=>({items:ids.map(demandId=>({demandId}))});
const stale={status:409};
const verify=(reader,draft)=>reader.reviewReport({verify:draft,questions:true});
const check=(reader,draft)=>reader.reviewReport({check:draft,questions:true});
const privateData=/fixture-sid|业务原话|不应复制|只供内网|推断原文|作业明细|signature|project-memory|推荐的动作|qualityChecks|sourceLabel|watchKey|\.example/;

async function run(t,{count=2,company='team',grants=['project.analysis.read','project.memory.lookup'],scope=['1','2'],sources=1}={}){
  const h=await setup(t,count,company,grants);
  const apps=JSON.parse(h.env.FLOWDESK_AGENT_CONNECTORS);
  const producers=Array.from({length:sources},(_,i)=>({company,demandIds:scope,id:i?'writer-'+i:'writer',token:crypto.randomUUID(),
    label:'只供内网',actions:['project.context.read','analysis.submit']}));
  h.env.FLOWDESK_AGENT_CONNECTORS=JSON.stringify([...apps,...producers]);
  for(const source of producers)await json(h.call(registry,{connector:source.id,enabled:true,generation:''},h.actor,company));
  const send=(u,o)=>agentApi(new Request(u,o),h.db,h.env);
  const writers=producers.map(source=>projectClient({url:'https://local.test',...source},send));
  const at=Date.now()-120000;let seq=0;
  const submit=async(id,question,type='risk',did=false)=>{
    const writer=writers[seq%writers.length];
    const demandId=String(id),context=await writer.context(demandId),e=context.experiment;
    const wait=type==='wait'||type==='empty',d=e.did;
    const scope={...e.ordinary,placements:e.placements,armIds:e.arms.map(a=>a.id),aggregation:'sid_macro_mean'};
    if(did)scope.did={startDate:d.startDate,baselineEnd:d.baselineEnd,intervention:d.intervention,
      excludedDates:d.excludedDates.filter(date=>date>=d.startDate&&date<=d.baselineEnd)};
    return writer.analysis(context,{schemaVersion:1,analysisId:'local-'+(++seq),demandId,segment:e.segment,
      generatedAt:new Date(at+seq).toISOString(),configVersion:e.configVersion,scope,
      skill:{id:'quality',version:'1.2'},...(question?{question:{id:question,label:'不应复制'+question}}:{}),
      provenance:{provider:'fixture',jobRef:'opaque-ref',coverage:type==='empty'?'no_data':wait?'pending':'complete',
        dataThrough:type==='wait'?null:day(7)},
      facts:wait?[]:[{key:'leads',label:'作业明细',unit:'%',values:{'arm-1':23,'arm-2':25}}],
      qualityChecks:wait?[]:[{key:'not-linked',label:'业务原话',status:type==='risk'?'review':'ok',value:type==='risk'?4:0,unit:'条'}],
      limitations:wait?['等待数据']:[],inferences:wait?[]:['推断原文'],recommendations:wait?[]:['推荐的动作']});
  };
  return Object.assign(h,{submit,app:h.client(),send,company});
}

test('an independent risk and a pending DID survive a healthy linked decision without touching any observations or decisions',async t=>{
  const h=await run(t);
  await h.save({...experiment({did:false}),title:'推荐卡排序'},h.company);
  const linked=await h.submit(1,'trend','ok');
  await h.command({op:'capture',analysisReceipt:linked.id,parts:[{kind:'decision',text:'先不放量'},{kind:'action',text:'等够三天再看'}]},h.actor,h.company,1);
  await h.capture(2);
  const draft=await h.app.reviewReport(selection('2','1'));
  assert.equal(draft.items[1].analysis.comparison,'waiting');
  const risk=await h.submit(1,'quality');
  await h.submit(2,'supply','wait',true);
  // Same-decision evidence still matches. The rest of the project needs a separate read.
  assert.deepEqual(await h.app.reviewReport({verify:draft}),draft);
  const before=h.sql('SELECT total_changes() n');
  const report=await verify(h.app,draft);
  assert.equal(report.view,'review-report-questions');assert.equal(report.state,'scanned');
  assert.equal(report.requiresHumanDecision,true);assert.equal(report.reportRevision,draft.revision);
  assert.deepEqual(report.projects.map(p=>[p.demandId,p.checked,p.review,p.wait]),[['2',1,0,1],['1',2,1,0]]);
  assert.equal(report.projects[0].items[0].method,'did');assert.equal(report.projects[0].items[0].baseline.coveredDays,0);
  assert.equal(report.projects[0].items[0].period.did.intervention,day(4));
  const pointer=report.projects[1].items[0];
  assert.equal(pointer.receipt,risk.id);
  assert.equal((await h.app.question('1',pointer.receipt,pointer.key)).items[0].latestAttempt.id,pointer.receipt);
  assert.ok(report.text.includes(draft.text));
  assert.match(report.text,/AD-1.*2\/2 题.*需核对 1/);assert.match(report.text,/AD-2.*待补 1/);
  assert.match(report.text,/DID.*空转期.*0\/3/);assert.match(report.text,/质量项待核对/);
  assert.doesNotMatch(JSON.stringify(report),privateData);assert.doesNotMatch(report.text,/推断原文|[a-f0-9]{64}/);
  assert.ok(!report.text.includes(pointer.receipt));
  const guide=await check(h.app,draft);
  assert.match(guide.text,/^同段分析 · 1 题需核对，1 题待补/);
  assert.match(guide.text,/--verify --text --questions/);
  assert.match(guide.text,/AD-1.*需核对 1/);assert.doesNotMatch(guide.text,/净变化|相对变化|推算日均/);
  assert.deepEqual(h.sql('SELECT total_changes() n'),before);
  await assert.rejects(h.app.reviewReport({verify:report}),{cliCode:'REPORT_INVALID'});
  await h.submit(1,'quality','ok');
  assert.equal((await verify(h.app,draft)).projects[1].review,0);
});

test('missing access, no authorized source and no questions are distinct, with no automatic scans or extra grants',async t=>{
  const h=await run(t,{grants:[],company:'default'});
  await h.capture(1);
  const draft=await h.app.reviewReport(selection('1')),calls=[];
  const app=h.client(0,(u,o)=>{calls.push(u.pathname);return h.send(u,o);});
  const result=await verify(app,draft);
  assert.equal(result.state,'missing_grant');assert.deepEqual(result.projects,[]);
  assert.ok(result.text.includes(draft.text));assert.match(result.text,/未获.*分析读取/);
  await assert.rejects(app.reviewReport({topics:draft,demandId:'1'}),{cliCode:'MISSING_GRANT'});
  assert.ok(calls.every(v=>!v.includes('analysis-results')));
  const g=await run(t,{scope:['1'],grants:['project.analysis.read']});
  await g.capture(1);await g.capture(2);
  const preview=await g.app.reviewReport(selection('2','1'));
  const empty=await verify(g.app,preview);
  assert.equal(empty.state,'partial');
  assert.deepEqual(empty.projects.map(p=>p.state),['no_source','no_questions']);
  assert.match(empty.text,/无可读来源/);assert.match(empty.text,/暂无可读分析问题/);
  assert.doesNotMatch(empty.text,/未发现待办/);
  assert.doesNotMatch(empty.text,/风险 0|全部通过/);
  assert.equal((await g.app.reviewReport({topics:preview,demandId:'1'})).state,'no_questions');
  assert.equal((await g.app.reviewReport({topics:preview,demandId:'2'})).state,'no_source');
});

test('identical hints keep separate receipts and open names only for one selected project in the domain',async t=>{
  const h=await run(t),reads=[];
  await h.capture(1);await h.capture(2);
  const draft=await h.app.reviewReport(selection('2','1'));
  const cost=await h.submit(1,'cost'),link=await h.submit(1,'link');
  await h.submit(1,'ready','ok');
  await h.submit(1,'supply','wait',true);
  await h.submit(2,'another');
  const before=h.sql('SELECT total_changes() n');
  const report=await verify(h.app,draft);
  assert.equal(report.text.split('\n').filter(s=>s.includes('质量项待核对')).length,2);
  assert.match(report.text,/2 题.*质量项待核对/);
  assert.doesNotMatch(JSON.stringify(report),privateData);
  const guide=await check(h.app,draft);
  assert.match(guide.text,/--topics 1\b/);
  assert.doesNotMatch(JSON.stringify(guide),privateData);
  const client=h.client(0,(url,opts)=>{
    if(url.pathname.endsWith('analysis-results'))reads.push([url.searchParams.get('view'),url.searchParams.get('demandId')]);
    return h.send(url,opts);
  });
  const params={topics:draft,demandId:'1'};
  const pending=client.reviewReport(params);
  params.demandId='2';
  const topics=await pending;
  assert.deepEqual(reads,[['attention','1'],['attention','1']]);
  assert.equal(topics.view,'review-report-topics');assert.equal(topics.scope,'in_domain_only');
  assert.equal(topics.reportRevision,draft.revision);
  assert.equal(topics.revision,report.projects[1].revision);
  assert.equal(topics.demandId,'1');assert.equal(topics.segment,1);
  assert.equal(topics.text,undefined);
  assert.deepEqual(topics.items.map(i=>i.label),['不应复制link','不应复制cost','不应复制supply']);
  assert.deepEqual(topics.items.map(i=>i.checkLabel),['业务原话','业务原话',null]);
  assert.deepEqual(topics.items.slice(0,2).map(i=>i.receipt),[link.id,cost.id]);
  assert.equal(topics.items[2].method,'did');
  assert.equal(topics.items[2].kind,'wait');
  assert.doesNotMatch(JSON.stringify(topics),/fixture-sid|another|只供内网|作业明细|opaque-ref|推断原文|推荐的动作|signature|qualityChecks|sourceLabel|figures/);
  const p=topics.items[1],exact=await h.app.question('1',p.receipt,p.key);
  assert.equal(exact.items[0].question.label,p.label);
  assert.deepEqual(await client.reviewReport({topics:draft,demandId:'1',revision:topics.revision}),topics);
  assert.deepEqual(h.sql('SELECT total_changes() n'),before);
  await h.submit(1,'cost','ok');
  await assert.rejects(client.reviewReport({topics:draft,demandId:'1',revision:topics.revision}),stale);
  await assert.rejects(client.reviewReport({topics:draft,demandId:'2',revision:topics.revision}),stale);
  const now=await client.reviewReport({topics:draft,demandId:'1'});
  assert.notEqual(now.revision,topics.revision);
  assert.deepEqual(now.items.map(i=>i.label),['不应复制link','不应复制supply']);
});

test('topic lookup rechecks the draft and the selected question index, even for a single label',async t=>{
  const h=await run(t);
  await h.capture(1);
  const draft=await h.app.reviewReport(selection('1'));
  await h.submit(1,'cost');
  let touched=0;
  const client=h.client(0,async(u,o)=>{
    const reply=await h.send(u,o);
    if(u.pathname.endsWith('analysis-results')&&!touched++)await h.submit(1,'cost','ok');
    return reply;
  });
  const locate=topics=>client.reviewReport({topics,demandId:'1'});
  await assert.rejects(client.reviewReport({topics:draft,demandId:'2'}),{cliCode:'INVALID_ARGUMENT'});
  await assert.rejects(client.reviewReport({topics:draft,demandId:'1',questions:true}),{cliCode:'INVALID_ARGUMENT'});
  await assert.rejects(locate({...draft,text:'changed'}),{cliCode:'REPORT_INVALID'});
  assert.equal(touched,0);
  await assert.rejects(locate(draft),stale);
  assert.ok(touched>=2);
  await h.capture(1,later);
  await assert.rejects(locate(draft),stale);
  const choose=await h.app.reviewReport(selection('1'));
  await assert.rejects(locate(choose),{cliCode:'REPORT_INVALID'});
});

test('a legacy skill label stays local, with no nested source fields or misleading control characters',async t=>{
  const h=await run(t);
  await h.capture(1);
  const draft=await h.app.reviewReport(selection('1'));
  await h.submit(1,null);
  const app=h.client(0,async(u,o)=>{
    const reply=await h.send(u,o);
    if(!u.pathname.endsWith('analysis-results'))return reply;
    const data=await reply.json(),[risk]=data.items;
    Object.assign(risk.question,{detail:'内部原文'});
    Object.assign(risk.check,{label:'首项\u202e\n  需核对',notes:'内部说明'});
    return Response.json(data);
  });
  const result=await app.reviewReport({topics:draft,demandId:'1'});
  assert.equal(result.items[0].origin,'skill');
  assert.equal(result.items[0].label,'quality');
  assert.equal(result.items[0].checkLabel,'首项 需核对');
  assert.doesNotMatch(JSON.stringify(result),/内部原文|内部说明|qualityChecks|sourceLabel|opaque-ref|\u202e/);
  assert.doesNotMatch((await verify(app,draft)).text,/首项|内部原文|内部说明|\u202e/);
});

test('scan only signed choices, refuse stale sources and verify again across independent projects',async t=>{
  const h=await run(t);
  await h.capture(1);await h.capture(2);
  await h.submit(1,'trend','ok');await h.submit(2,'quality');
  const draft=await h.app.reviewReport(selection('1','2'));
  let late=true;
  const first=Promise.withResolvers();
  const ids=[];
  const client=h.client(0,async(u,o)=>{
    const id=u.searchParams.get('demandId');
    if(u.pathname.endsWith('analysis-results')){
      ids.push(id);
      assert.equal(u.searchParams.has('ids'),false);
      assert.equal(u.searchParams.get('view'),'attention');
      if(id==='1'&&late){
        const result=await h.send(u,o);
        first.resolve();
        return result;
      }
      if(id==='2'&&late){await first.promise;late=false;await h.submit(1,'trend');}
    }
    return h.send(u,o);
  });
  await assert.rejects(verify(client,draft),stale);
  assert.ok(ids.filter(i=>i==='1').length>1);
  const one=await h.app.reviewReport(selection('1'));
  ids.length=0;
  await assert.rejects(verify(client,{...one,items:draft.items}),{cliCode:'REPORT_INVALID'});
  await assert.rejects(client.reviewReport({refresh:one,questions:true}),{cliCode:'INVALID_ARGUMENT'});
  await assert.rejects(client.reviewReport({...selection('1'),questions:true}),{cliCode:'INVALID_ARGUMENT'});
  assert.equal(ids.length,0);
  await check(client,one);
  assert.deepEqual(ids,['1','1']);
  await h.capture(1,later);
  const menu=await h.app.reviewReport(selection('1'));
  await assert.rejects(check(client,menu),{cliCode:'REPORT_INVALID'});
  await assert.rejects(verify(client,one),stale);
  assert.deepEqual(ids,['1','1']);
});

test('the first page can be quiet and temporary loss of a different project cannot yield a partial clearance',async t=>{
  const h=await run(t);
  await h.capture(1);await h.capture(2);
  const draft=await h.app.reviewReport(selection('1','2'));
  await h.submit(1,'late','wait');
  for(let i=0;i<24;i++)await h.submit(1,'known-'+i,'ok');
  const listing=await check(h.app,draft);
  assert.equal(listing.projects[0].checked,25);
  assert.equal(listing.projects[0].wait,1);
  assert.equal(listing.projects[0].items[0].page,2);
  let changed=false;
  const client=h.client(0,async(u,o)=>{
    if(!changed&&u.searchParams.get('demandId')==='2'){
      changed=true;await h.save({...h.rows[0],visibility:'private'},h.company);
    }
    return h.send(u,o);
  });
  await assert.rejects(verify(client,draft),{status:404});
});

test('distinguish confirmed empty from pending and preserve true totals even with more than eight examples',async t=>{
  const h=await run(t);
  await h.capture(1);
  const draft=await h.app.reviewReport(selection('1'));
  for(let n=0;n<9;n++)await h.submit(1,'risk-'+n);
  await h.submit(1,'empty','empty');await h.submit(1,'wait','wait');
  const report=await verify(h.app,draft);
  const [p]=report.projects;
  assert.equal(p.review,9);assert.equal(p.wait,2);assert.equal(p.omitted,1);assert.equal(p.items.length,10);
  assert.match(report.text,/已产出无数据/);assert.match(report.text,/待产出/);assert.match(report.text,/SID 宏平均/);
  assert.match(report.text,/另有 1 项未展开/);
  const brief=await check(h.app,draft);
  assert.match(brief.text,/另有 9 项未展开/);
  assert.doesNotMatch(brief.text,/不应复制|有效线索回执|[a-f0-9]{64}/);
  const topics=await h.app.reviewReport({topics:draft,demandId:'1'});
  assert.equal(topics.items.length,11);assert.equal(topics.omitted,0);
  assert.equal(topics.next,null);
});

test('do not publish a clean assessment from malformed coverage, revoked sources or an expired report',async t=>{
  const h=await run(t);
  await h.capture(1);
  const draft=await h.app.reviewReport(selection('1'));
  await h.submit(1,'quality');
  for(const change of [
    a=>a.projects['1'].segment++,a=>a.projects['1'].review--,a=>a.items[0].period.startDate='invalid',
    a=>a.items[0].method='did',a=>a.items[0].coveredDays=100,a=>a.items[0].period.excludedDays=50
  ]){
    const bad=h.client(0,async(u,o)=>{
      const res=await h.send(u,o);
      if(u.pathname.endsWith('analysis-results')){
        const a=await res.json();change(a);return Response.json(a);
      }
      return res;
    });
    await assert.rejects(verify(bad,draft));
  }
  const {generation}=(await json(h.call(registry,null,h.actor,h.company))).connectors.find(x=>x.id==='writer');
  let active=true;
  const app=h.client(0,async(u,o)=>{
    const res=await h.send(u,o);
    if(active&&u.pathname.endsWith('analysis-results')){
      active=false;await json(h.call(registry,{connector:'writer',enabled:false,generation},h.actor,h.company));
    }
    return res;
  });
  await assert.rejects(verify(app,draft),stale);
  assert.equal((await verify(h.app,draft)).projects[0].state,'no_source');
  await h.save({...h.rows[0],title:'已修改'},h.company);
  await assert.rejects(verify(h.app,draft),stale);
});

test('a ninth page from multiple providers stays explicitly incomplete and can be continued by revision',async t=>{
  const h=await run(t,{sources:3});
  await h.capture(1);
  const draft=await h.app.reviewReport(selection('1'));
  await h.submit(1,'oldest');
  for(let n=0;n<192;n++)await h.submit(1,'topic-'+n,'ok');
  const snapshot=await verify(h.app,draft),[project]=snapshot.projects;
  assert.equal(snapshot.state,'partial');assert.equal(project.total,193);
  assert.equal(project.checked,192);assert.equal(project.next,9);assert.equal(project.review,0);
  assert.match(snapshot.text,/192\/193 题.*尚未查完/);
  assert.doesNotMatch(snapshot.text,/未发现待办/);
  const topics=await h.app.reviewReport({topics:draft,demandId:'1'});
  assert.equal(topics.state,'partial');assert.equal(topics.next,9);
  assert.equal(topics.revision,project.revision);assert.equal(topics.items.length,0);
  const tail=await h.app.attention(project.demandId,{page:project.next,revision:project.revision});
  assert.equal(tail.items[0].kind,'review');assert.equal(tail.next,null);
});

test('the final check stays pinned if the host navigates away and reuses the same options object',async t=>{
  const h=await run(t);
  await h.capture(1);await h.capture(2);
  const request={verify:await h.app.reviewReport(selection('1')),questions:true};
  const other=await h.app.reviewReport(selection('2'));
  let changed=false;
  const app=h.client(0,async(u,o)=>{
    if(!changed&&u.pathname.endsWith('analysis-results')){
      changed=true;
      request.verify=other;
      // A journal change need not change the independent question index.
      await h.capture(1,later);
    }
    return h.send(u,o);
  });
  await assert.rejects(app.reviewReport(request),stale);
});

test('bound concurrent single-project checks and keep the original selection order on a busy agenda',async t=>{
  const ids=['8','3','1','6','5','7','4','2'];
  const h=await run(t,{count:8,scope:ids});
  for(const id of ids)await h.capture(id);
  const draft=await h.app.reviewReport(selection(...ids));
  let active=0,peak=0;
  const order=[];
  const client=h.client(0,async(u,o)=>{
    if(!u.pathname.endsWith('analysis-results'))return h.send(u,o);
    order.push(u.searchParams.get('demandId'));
    peak=Math.max(peak,++active);
    try{
      await new Promise(done=>setImmediate(done));
      return await h.send(u,o);
    }finally{active--;}
  });
  const result=await verify(client,draft);
  assert.deepEqual(result.projects.map(p=>p.demandId),ids);
  assert.deepEqual(order,[...ids,...ids]);
  assert.equal(peak,2);assert.equal(active,0);
  const attempted=[];
  const failed=h.client(0,async(u,o)=>{
    if(u.pathname.endsWith('analysis-results')){
      const id=u.searchParams.get('demandId');
      attempted.push(id);
      if(id===ids[0])return Response.json({error:'unavailable'},{status:503});
    }
    return h.send(u,o);
  });
  await assert.rejects(check(failed,draft),{status:503});
  assert.deepEqual(attempted,ids.slice(0,2));
});

// Disposable localhost rehearsal. Two real CLI processes, two test producers.
// Only synthetic local SQL. No live models, remote agents or customer data.
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath} from 'node:url';
import {projectClient} from './client.mjs';

const cli=fileURLToPath(new URL('./cli.mjs',import.meta.url));
const company='default',id='1001',question='daily-quality';
function read(url,token,args,packet,command='handoff'){
  return new Promise((resolve,reject)=>{
    const env={LOCAL_FLOWDESK_URL:url,LOCAL_FLOWDESK_COMPANY:company,LOCAL_FLOWDESK_TOKEN:token};
    const child=execFile(process.execPath,[cli,command,id,...args],{env,timeout:20000},(err,out,stderr)=>{
      try{
        if(err)return reject(Object.assign(Error('双端核对未完成'),{code:JSON.parse(stderr).code}));
        resolve(JSON.parse(out));
      }catch{reject(Error('核对单读取失败'));}
    });
    child.stdin.end(packet&&JSON.stringify(packet));
  });
}

// Fixed report from two synthetic inventory slices. No inputs from the query.
function fixedReport(dates,arms){
  return dates.map(date=>({date,groups:Object.fromEntries(arms.map(({id,role})=>{
    const slices=role==='control'?[[800,26,18],[600,14,10]]:[[864,28,20],[648,20,12]];
    const sum=i=>slices.reduce((n,r)=>n+r[i],0);
    return [id,{spend:sum(0),deep:sum(1),valid:sum(2)}];
  }))}));
}

// Codex-authored query on separately generated conversion events and charges.
// A single block of eight late validations changes the direction of valid CPA.
function queryEvents(dates,arms,revised){
  const db=new DatabaseSync(':memory:');
  try{
    db.exec('CREATE TABLE billing(day,arm,cost);CREATE TABLE events(day,arm,n,valid,UNIQUE(day,arm,n))');
    const charge=db.prepare('INSERT INTO billing VALUES(?,?,?)');
    const event=db.prepare('INSERT INTO events VALUES(?,?,?,?)');
    for(const day of dates)for(const {id,role} of arms){
      const base=role==='control',limit=base?28:day===dates[1]&&!revised?24:32;
      for(let i=0;i<4;i++)charge.run(day,id,base?350:378);
      for(let n=0;n<(base?40:48);n++)event.run(day,id,n,Number(n<limit));
    }
    const rows=db.prepare(`WITH cost AS (SELECT day,arm,sum(cost) spend FROM billing GROUP BY day,arm),
      leads AS (SELECT day,arm,count(*) deep,sum(valid) valid FROM events GROUP BY day,arm)
      SELECT day,arm,spend,deep,valid FROM cost JOIN leads USING(day,arm) ORDER BY day,arm`).all();
    return dates.map(date=>({date,groups:Object.fromEntries(rows.filter(r=>r.day===date)
      .map(({arm,spend,deep,valid})=>[arm,{spend,deep,valid}]))}));
  }finally{db.close();}
}

function producer(route){
  const skillId='test-'+route;
  return {id:skillId,token:randomUUID(),label:'模拟 '+route,company,demandIds:[id],
    actions:['project.context.read','analysis.submit'],
    leadSource:{route,skillId,skillVersion:'1',provider:route==='agent'?'events':'totals',
      definition:'qualified-v1',attribution:'week-v1',upstreams:['fixture-'+route]}};
}

async function produce(url,app,revised=false){
  const client=projectClient({url,company,token:app.token}),ctx=await client.context(id);
  const {ordinary,placements,arms,segment,configVersion}=ctx.experiment;
  const {skillId,provider,route}=app.leadSource;
  const dates=Array.from({length:3},(_,i)=>new Date(Date.parse(ordinary.startDate)+86400000*i).toISOString().slice(0,10));
  assert.equal(dates.at(-1),ordinary.endDate);
  const rows=route==='code'?fixedReport(dates,arms):queryEvents(dates,arms,revised);
  const values=Object.fromEntries(arms.map(({id})=>[id,rows.reduce((n,d)=>n+d.groups[id].valid,0)]));
  const receipt=await client.analysis(ctx,{
    schemaVersion:1,analysisId:randomUUID(),demandId:id,segment,configVersion,generatedAt:new Date().toISOString(),
    question:{id:question,label:'有效线索核对'},skill:{id:skillId,version:'1'},
    scope:{...ordinary,placements,armIds:arms.map(a=>a.id),aggregation:'group_sum'},
    provenance:{provider,jobRef:randomUUID(),coverage:'complete',dataThrough:ordinary.endDate},
    leadDays:rows.map(r=>({...r,unlinked:0,duplicates:0,conflicts:0})),
    facts:[{key:'valid_leads',unit:'条',label:'有效线索',values}],
    qualityChecks:[{key:'dedup',label:'残余重复',unit:'条',value:0,status:'ok'}],
    limitations:[],inferences:[],recommendations:[]
  });
  return receipt.id;
}

export async function exchangeDemo(rehearse){
  const agent=producer('agent'),code=producer('code');
  const peer={id:'second-host',token:randomUUID(),company,label:'第二个只读端',demandIds:[id],
    actions:['project.context.read','project.analysis.read','project.memory.read','project.memory.lookup'],
    decisionIndex:true,resumeIndex:true};
  await rehearse(async({url,apps,client,owner})=>{
    const packet=()=>read(url,apps.evidenceReader,['--question',question]);
    const all=()=>read(url,apps.evidenceReader,['--checks']);
    const verify=expected=>read(url,peer.token,['--verify'],expected);
    const other=projectClient({url,company,token:peer.token});
    const receipts=await Promise.all([produce(url,agent),produce(url,code)]);
    // The second host knows only the project id. It discovers the question
    // and both receipts without a model, a transferred file or peer token.
    const resume=()=>read(url,peer.token,['--checks'],undefined,'resume');
    const scan=(...args)=>read(url,peer.token,['--all',...args],undefined,'lead-checks');
    const directory=await read(url,apps.evidenceReader,[],undefined,'lead-checks');
    const discovered=(await resume()).leadChecks;
    assert.deepEqual(discovered.items,directory.items);
    assert.notEqual(discovered.revision,directory.revision);
    assert.equal(discovered.checked,1);assert.equal(discovered.partial,false);
    const [issue]=discovered.items;
    const report=await scan('1',discovered.revision);
    assert.deepEqual(report.items,[{...issue,page:1}]);
    assert.deepEqual(report.locations.opposite,{count:1,pages:[1]});
    assert.match(report.message,/Agent 查询 24 条、固定代码 32 条/);
    assert.match(report.message,/Agent 查询 \+3\.09%、固定代码 -5\.50%/);
    assert.equal(report.independence,'unknown');
    console.log('PASS 按项目定位分歧。'+report.message);
    assert.equal(issue.question.id,question);assert.equal(issue.state,'different');
    const pins=issue.sources.map(s=>s.receipt);
    assert.deepEqual(new Set(pins),new Set(receipts));
    const base=await other.compareLeads(id,{question:issue.question.id,receipts:pins});
    assert.deepEqual(issue.original.firstChange,base.original.changes[0]);
    const {changes,pairs}=base.original;
    assert.equal(changes.length,1);assert.equal(changes[0].field,'valid');
    assert.deepEqual([changes[0].left,changes[0].right],[24,32]);
    assert.equal(pairs[0].opposite,true);
    assert.ok(Math.abs(pairs[0].leftPct-100*(4536/88/50-1))<1e-8);
    assert.ok(Math.abs(pairs[0].rightPct+5.5)<1e-8);
    assert.equal(base.lineage.independence,'unknown');
    const adjusted=await other.compareLeads(id,{question,receipts,excluded:[changes[0].date]});
    assert.deepEqual(adjusted.original,base.original);
    assert.equal(adjusted.exploration.state,'matched');assert.equal(adjusted.exploration.pairedDays,2);
    console.log('模拟差异',changes[0].date,'有效线索 24 / 32，三日有效 CPA 变化 +3.09% / −5.50%。只看另两日一致，原差异保留。');

    const initial=await packet();
    assert.equal(initial.analysis.state,'different');assert.equal(initial.analysis.paths,'declared_separate');
    const risk=changes[0].date+' 有效线索相差 8 条，先核查关联延迟';
    const preview=await client.prepareCapture(id,{demandId:id,type:'analysis',risk,next:'待核实'});
    const sent=await client.submitCapture(id,preview);
    assert.deepEqual(await client.submitCapture(id,preview),sent);
    assert.equal((await verify(initial)).state,'same_view');
    assert.equal(initial.total,0);
    const inbox='/api/agent/v1/observations',pending=await owner(inbox+'?demandId='+id);
    for(const {id:ticket,slot} of sent.items){
      const change=slot==='risk'?{decision:'accept',kind:'hypothesis',text:'复查中间日八条线索的入库时间'}:{decision:'ignore'};
      const {demandVersion}=pending.items.find(n=>n.id===ticket);
      await owner(inbox+'/'+ticket+'/decision',{demandVersion,...change});
    }
    const update=await verify(initial);
    assert.equal(update.state,'changed');assert.deepEqual(update.differences,['memory']);
    const current=await packet();
    const every=await all();
    assert.equal(every.analysis,null);assert.equal(every.checks.total,1);
    assert.deepEqual(every.checks.counts,{different:1});
    const whole=await verify(every);
    assert.equal(whole.state,'same_view');
    assert.match(whole.message,/1 题有差异/);
    assert.deepEqual(whole.current.checks.pathCounts,{declared_separate:1});
    for(const term of [question,risk,changes[0].date,...receipts,discovered.revision,apps.evidenceReader,peer.token])
      assert.equal(JSON.stringify([every,whole]).includes(term),false,'核对单不能携带问题编号、正文、回执、日期、游标或令牌');
    const shared=await verify(current);
    assert.equal(shared.state,'same_view');
    assert.match(shared.message,/两路取数有差异/);
    const view=await resume();
    assert.deepEqual(view.leadChecks.items,discovered.items);
    console.log('PASS 仅用项目编号找回当前问题与两条回执，跨端共享短句与原始差异可同时核实。');
    assert.equal(view.items.length,1);assert.equal(view.items[0].text,'复查中间日八条线索的入库时间');
    assert.equal(view.items[0].generated,true);
    assert.equal((await other.handoff(id,{expected:update.current})).state,'same_reader');
    console.log('PASS 两个独立读端看见同一份已收录假设，未带入忽略项。取数结果仍有差异。');

    const revised=await produce(url,agent,true);
    await assert.rejects(other.leadChecks(id,{revision:discovered.revision}),{status:409});
    const again=await resume();
    assert.deepEqual(again.items,view.items);
    assert.deepEqual(again.leadChecks.counts,{matched:1});
    assert.deepEqual(again.leadChecks.changeCounts,{aligned:1});
    const {recentChange:change,lineage}=again.leadChecks.items[0];
    assert.equal(lineage.check.routes[change.sourceIndex],'agent');
    assert.equal(change.receipt,revised);
    assert.deepEqual([change.previousReceipt,change.peerReceiptAtChange],receipts);
    assert.deepEqual(change.firstChange,{date:changes[0].date,armId:changes[0].armId,field:'valid',from:24,to:32,delta:8});
    assert.equal(change.examplePair.beforePct,pairs[0].leftPct);
    assert.equal(change.examplePair.afterPct,pairs[0].rightPct);
    assert.deepEqual((await read(url,apps.evidenceReader,[],undefined,'lead-checks')).items,again.leadChecks.items);
    console.log('PASS 仅用项目编号复查订正。模拟查询侧中间日有效线索 24 → 32，三日有效 CPA 涨幅 +3.09% → −5.50%。原手记未改。');
    await assert.rejects(scan('1',discovered.revision),{code:'HTTP_409'});
    const rescanned=await scan();
    assert.deepEqual(rescanned.counts,{matched:1});
    assert.deepEqual(rescanned.changeCounts,{aligned:1});
    assert.equal(rescanned.attention,1);
    assert.match(rescanned.message,/从 24 变为 32/);
    const changed=await verify(every);
    assert.deepEqual(changed.differences,['analysis']);
    assert.deepEqual(changed.current.checks.changeCounts,{aligned:1});
    const latest=await all();
    assert.deepEqual(latest.checks,changed.current.checks);
    assert.equal((await verify(latest)).state,'same_view');
    console.log('PASS 整段双端核对仅需项目编号。订正前两端看到同一分歧，订正后旧单提示分析变化，新单数值一致。');
    const correction=await verify(current);
    assert.equal(correction.state,'changed');assert.deepEqual(correction.differences,['analysis']);
    assert.equal(correction.current.analysis.state,'matched');
    const refreshed=await packet();
    const checked=await verify(refreshed);
    assert.equal(checked.state,'same_view');
    assert.match(checked.message,/来源独立性与业务结论仍须人工核实/);
    await assert.rejects(other.compareLeads(id,{receipts}),{status:409});
    const path='/api/agent/v1/connectors';
    const {generation}=(await owner(path)).connectors.find(a=>a.id===peer.id);
    await owner(path,{connector:peer.id,enabled:false,generation});
    await assert.rejects(verify(current),{code:'HTTP_401'});
    await assert.rejects(verify(latest),{code:'HTTP_401'});
    await assert.rejects(scan(),{code:'HTTP_401'});
    await assert.rejects(resume(),{code:'HTTP_401'});
    assert.deepEqual(await packet(),refreshed);
    assert.equal((await owner('/api/workspace')).revision,1);
    console.log('PASS 订正后旧核对单提示数据已变，重新核对一致。撤权后第二端不可读，实验与流量未变。');
  },{extraApps:[agent,code,peer]});
}

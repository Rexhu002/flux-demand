// Node 24: node .github/qa/year.mjs [--output /tmp/year.json]
// Synthetic data only. No listening socket, network fetch, credentials or deployment database.
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,rmSync,statSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {parseArgs} from 'node:util';
import {availableParallelism} from 'node:os';
import {openDatabase} from '../../server/sqlite.mjs';
import {workbenchApi} from '../../server/member-access.mjs';
import {workspaceRecordKey} from '../../server/api.mjs';

const {values:{output}}=parseArgs({options:{output:{type:'string'}}});
const dayMs=86400000,beijingToday=()=>Math.floor((Date.now()+8*3600000)/dayMs);
const anchor=beijingToday(),day=i=>new Date((anchor+i)*dayMs).toISOString().slice(0,10);
const list=(n,f)=>Array.from({length:n},(_,i)=>f(i));
const owner={issuer:'company-sso',subject:'qa-owner',owner:true};
const subject=i=>'member-'+(i%50);
const member={issuer:owner.issuer,subject:subject(0)};
const work='/api/workspace',samples=9;
const scenes=['信息流','底部卡片'];
const summary={
  schemaVersion:1,ok:false,environment:{parallelism:availableParallelism(),node:process.version,sqlite:process.versions.sqlite,platform:process.platform,arch:process.arch},
  scope:{
    from:day(-365),through:day(-1),timezone:'Asia/Shanghai',
    fixture:'临时 SQLite 文件。50 个成员授权、业务数据经工作台 API 写入，SQL 补足初始审计事件。独立管理员身份不计入成员。',
    timing:'串行调用 workbenchApi 到读取完整响应字节，包含授权与序列化。首个请求单列，后续 9 次取中位数和最近秩 P95（即最大值）。响应大小为未压缩 JSON 字节数。',
    connection:'各组从新连接开始。fresh 每次重开连接以清空进程内读取缓存，不清理操作系统缓存。repeat 组内复用连接。连接建立、数据准备、解析与断言均不计时。',
    exclusions:'未测浏览器渲染、网络、外部数据源、D1 或并发吞吐。性能仅作趋势参考。'
  },
  seed:{},checks:[],metrics:[]
};
const scratch=mkdtempSync(join(tmpdir(),'flowdesk-year-')),file=join(scratch,'annual.sqlite');
let db;
function reopen(){
  db?.close();
  db=openDatabase(file);
}
const one=sql=>db.prepare(sql).all().results[0];
const changed=(c,v)=>({c,k:workspaceRecordKey(c,v),v});
const round=x=>Math.round(x*100)/100;
async function request(path,{actor=owner,body,key,status=200}={}){
  const init=body?{method:'POST',headers:{'Content-Type':'application/json',...(key?{'Idempotency-Key':key}:{})},
    body:JSON.stringify(body)}:{};
  const req=new Request('https://year.test'+path,init);
  const start=performance.now();
  const res=await workbenchApi(req,db,{},'',actor);
  const bytes=await res.bytes(),elapsed=performance.now()-start;
  const data=JSON.parse(Buffer.from(bytes).toString());
  assert.equal(res.status,status,path+' returned '+res.status+' '+(data.error||''));
  return {data,elapsed,bytes:bytes.length};
}

// Each experiment has two non-overlapping SID assignments. AD-1 exercises a
// complete year with 18 samples/day. Others have two 14-day observation windows.
function experimentStage(id,segment,start,end){
  const long=id===1,arms=list(long?3:2,i=>({
    name:'流量组 '+i,role:i?'treatment':'control',strategy:i?'调整排序':'保留排序',
    sid:list(long?3:1,j=>'S'+id+'-'+segment+'-'+i+j).join('、')
  }));
  const sids=arms.flatMap(arm=>arm.sid.split('、'));
  const sidDaily=list(end-start+1,d=>scenes.flatMap((placement,p)=>sids.map((sid,i)=>({
    date:day(start+d),sid,placement,impressions:10000+id*7+i,clicks:80+i+d%5,deep:(i+d)%4,
    spend:d===0&&i===0?0:(12000+id+p*30+i*7+d)/100,updatedAt:day(start+d+1)+'T00:00:00.000Z'
  })))).flat();
  return {experimentId:'qa-'+id+'-'+segment,sidStart:day(start),expStart:day(start+1),expEnd:day(end),
    experimentArms:arms,placements:scenes,sidDaily};
}
function demand(id){
  const ownerId=subject(id-1),end=id===1?-1:-1-(id*13)%337;
  const row={id,title:'模拟策略需求 '+id,owner:ownerId,owners:[ownerId],engineers:[subject(id)],rank:id,
    cat:['流量策略','竞价变现','广告体验','数据度量'][id%4],priority:'P1 高',
    state:id<=300?(end===-1?'实验中':'已结束'):['开发中','待排期','暂停'][id%3],
    created:day(-365),updated:day(end),logs:[{at:day(-365)+'T00:00:00.000Z',text:'登记模拟需求'}]};
  if(id>300)return row;
  const cut=id===1?-183:end-13;
  const old=experimentStage(id,1,id===1?-365:cut-14,cut-1);
  return {...row,...experimentStage(id,2,cut,end),segmentHistory:[{...old,number:1,start:old.sidStart,closed:day(cut)}]};
}
function report(mode,i,offset){
  const width=mode==='week'?7:1,start=day(offset-width+1),end=day(offset),savedAt=end+'T06:30:00.000Z';
  const demandIds=list(12,n=>1+(i*7+n)%300);
  const markdown='# 模拟'+mode+' '+end+'\n'+demandIds.map(id=>'### AD-'+id+' 策略复核\n核对分组、流量与完整日口径，保留复查记录。').join('\n');
  const base={id:mode+'-'+i,mode,start,end,scope:'全部',demandIds,markdown,savedAt};
  if(mode==='standup')return {...base,observedThroughAt:savedAt,sinceAt:i?day(offset-1)+'T06:30:00.000Z':null};
  return {...base,through:end,comparison:{kind:'previous',start:day(offset-2*width+1),end:day(offset-width)},
    ...(mode==='week'?{usedForBriefing:true,weekDecisions:[{id:demandIds[0],judgment:'保持观察',nextStep:'下周复核'}]}:{})};
}
function board(i){
  return {id:'board-'+i,name:'经营趋势 '+i,source:'workspace',savedAt:day(-i-1)+'T00:00:00.000Z',
    query:{dataset:'revenue',dimensions:['date','scene'],metrics:['revenue','impressions'],rankMetric:'revenue',
      filters:['scene'],days:7+i,end:day(-1),scene:scenes[i%2],adType:'',tag:'',display:i%2?'line':'table',
      sort:'default',limit:'0',legend:true,grid:true}};
}

async function seed(){
  const start=performance.now();
  for(let i=0;i<50;i++){
    const operation={type:'saveMember',id:'grant-'+i,subject:subject(i),displayName:'模拟成员 '+i,
      roleId:'system:member',demandIds:[],revenueScopes:[],expiresAt:null};
    const {data}=await request('/api/team-access',{body:{revision:i,operation}});
    assert.equal(data.assignmentPeople.length,i+1);
  }
  let revision=0;
  async function write(c,rows){
    const {data}=await request(work,{body:{revision,changes:rows.map(v=>changed(c,v))}});
    assert.equal(data.revision,++revision);
  }
  for(let start=1;start<=2000;start+=100)await write('demands',list(100,i=>demand(start+i)));
  const revenue=list(365,i=>scenes.map((scene,j)=>({date:day(i-365),scene,impressions:50000+i,
    revenue:10000+i*2+j,customers:[{tag:'客户组 '+j,clicks:200+i,revenue:10000+i*2+j}]}))).flat();
  await write('revenue',revenue);
  const workingDays=list(365,i=>i-365).filter(i=>![0,6].includes(new Date(day(i)).getUTCDay())).slice(-250);
  await write('reportHistory',[...workingDays.flatMap((offset,i)=>['day','standup'].map(mode=>report(mode,i,offset))),
    ...list(52,i=>report('week',i,-358+i*7))]);
  await write('boardViews',list(100,board));
  const auditCount=one('SELECT count(*) n FROM audit_events').n;
  assert.ok(auditCount>0&&auditCount<100000);
  // Keep real generated events and supplement them in one isolated transaction.
  db.batch([db.prepare(`WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM n WHERE i+1<?)
    INSERT INTO audit_events(company_id,demand_id,action,at,actor_kind,actor_id,actor_label,request_id,detail)
    SELECT 'default',1+(i%2000),'demand.edit',strftime('%Y-%m-%dT09:00:00.000Z',?,(i%365)||' days'),
      'user',json_array('company-sso','member-'||(i%50)),'模拟成员 '||(i%50),'qa-'||i,'{"changes":[]}' FROM n`)
    .bind(100000-auditCount,day(-365))]);
  const counts=Object.fromEntries(db.prepare('SELECT collection,count(*) n FROM workspace_records GROUP BY collection').all().results.map(r=>[r.collection,r.n]));
  assert.deepEqual(counts,{demands:2000,revenue:730,reportHistory:552,boardViews:100});
  const {experiments,segments,facts,pages}=one(`SELECT count(DISTINCT demand_id) experiments,
    count(DISTINCT demand_id||'/'||segment) segments,sum(json_array_length(payload)) facts,count(*) pages FROM workspace_sid_pages`);
  assert.deepEqual([experiments,segments,facts],[300,600,6570+299*28*4]);
  const auditEvents=one('SELECT count(*) n FROM audit_events').n;
  assert.equal(auditEvents,100000);
  reopen();
  summary.seed={...counts,experiments,segments,sidObservations:facts,sidPages:pages,revenueDays:365,
    revenueTotal:revenue.reduce((n,row)=>n+row.revenue,0),members:50,standups:250,dailyReports:250,weeklyReports:52,
    auditEvents,generatedAudits:auditCount,syntheticAudits:auditEvents-auditCount,revision,
    sqliteBytes:statSync(file).size,elapsedMs:round(performance.now()-start)};
  summary.checks.push('年度数据规模与分段落库');
}

async function measure(name,path,check,{options=()=>({}),connection='repeat'}={}){
  const timings=[];
  let firstMs,bytes;
  for(let i=0;i<=samples;i++){
    if(connection==='fresh'||i===0)reopen();
    const result=await request(path,options(i));
    check(result.data,i);
    if(i===0){firstMs=round(result.elapsed);bytes=result.bytes;}
    else timings.push(result.elapsed);
  }
  const sorted=timings.toSorted((a,b)=>a-b);
  summary.metrics.push({name,path,connection,firstMs,medianMs:round(sorted[Math.floor(samples/2)]),
    p95Ms:round(sorted[Math.ceil(samples*.95)-1]),samplesMs:timings.map(round),responseBytes:bytes});
}
async function editSeries(name,row,revision,demandVersion){
  let firstPatch,lastPatch;
  await measure(name,work,data=>{
    assert.equal(data.revision,revision+1);
    assert.ok(data.demandVersion&&data.demandVersion!==demandVersion);
    ({revision,demandVersion}=data);
  },{options:i=>{
    row={...row,title:'年度模拟编辑 '+row.id+'-'+i};
    lastPatch={key:'qa-'+name+'-'+i,body:{revision,demandVersion,changes:[changed('demands',row)]}};
    firstPatch??=lastPatch;
    return lastPatch;
  }});
  summary.metrics.at(-1).requestBytes=Buffer.byteLength(JSON.stringify(lastPatch.body));
  const replay=await request(work,lastPatch);
  assert.equal(replay.data.revision,revision);
  await request(work,{body:firstPatch.body,status:409});
  return {row,revision};
}
function checkReports(reports){
  assert.equal(reports.length,552);
  assert.ok(reports.every(r=>!Object.hasOwn(r,'markdown')));
  for(const [mode,count] of [['standup',250],['day',250],['week',52]])assert.equal(reports.filter(r=>r.mode===mode).length,count);
  assert.equal(reports.find(r=>r.id==='week-51').weekDecisions[0].nextStep,'下周复核');
}
function verifyExperiment(row){
  assert.equal(row.id,1);
  const old=row.segmentHistory[0];
  assert.equal(old.closed,row.sidStart);
  assert.equal(old.sidDaily.length,182*18);
  assert.equal(row.sidDaily.length,183*18);
  assert.equal(old.sidDaily[0].date,day(-365));
  assert.equal(row.sidDaily.at(-1).date,day(-1));
  assert.notEqual(old.sidDaily[0].sid,row.sidDaily[0].sid);
  assert.equal(row.sidDaily[0].spend,0);
}
function checkView(view,data){
  assert.equal(data.projection,view);
  assert.equal(data.access.assignmentPeople.length,50);
  const {demands,revenue,boardViews,reportHistory}=data.records;
  assert.equal(demands.length,2000);
  const row=demands.find(r=>r.id===1);
  if(view==='home'){
    assert.equal(revenue.length,2*(14-(beijingToday()-anchor)));
    assert.ok(revenue.every(r=>!r.customers));
    assert.equal(boardViews.length+reportHistory.length,0);
    assert.equal(row.segmentHistory[0].sidDaily,undefined);
    assert.equal(FlowHomeSeries.unpack(row.homeSidSeries).length,183*18);
    return;
  }
  if(data.seriesFormat===1)FlowHomeSeries.expandWorkspace(demands);
  verifyExperiment(row);
  assert.equal(demands.filter(r=>r.segmentHistory?.length).length,300);
  assert.equal(demands.reduce((n,r)=>n+(r.sidDaily?.length||0)+(r.segmentHistory?.[0].sidDaily.length||0),0),summary.seed.sidObservations);
  assert.equal(new Set(revenue.map(r=>r.date)).size,365);
  assert.equal(revenue.reduce((n,r)=>n+r.revenue,0),summary.seed.revenueTotal);
  assert.equal(boardViews.length,100);
  if(view==='reporting')checkReports(reportHistory);
  else assert.equal(reportHistory.length,0);
}
async function run(){
  reopen();
  await seed();
  let regular,annual,versions,revision;
  for(const view of ['home','work','reporting']){
    const path=work+'?view='+view+'&series=1';
    for(const connection of ['fresh','repeat']){
      await measure(view,path,data=>{
        checkView(view,data);
        if(view==='work'){
          revision=data.revision;
          versions=data.access.demandVersions;
          regular=data.records.demands.find(r=>r.id===2);
          annual=data.records.demands.find(r=>r.id===1);
        }
      },{connection});
    }
  }
  summary.checks.push('首页缩略范围、需求和报告全量观测、经营金额与看板');
  await measure('reportIndex',work+'?view=report-index',data=>checkReports(data.reports));
  await measure('reportBody',work+'?view=report&id=week-51',data=>{
    assert.equal(data.record.id,'week-51');
    assert.match(data.record.markdown,/AD-/);
  });
  summary.checks.push('报告索引与按需读取原文');
  const asMember={options:()=>({actor:member})};
  await measure('memberList',work,data=>{
    assert.ok(data.access.restricted&&data.access.assignedProgress);
    assert.deepEqual(Object.keys(data.records),['demands']);
    assert.equal(data.records.demands.length,80);
    assert.equal(data.records.demands.find(r=>r.id===1).latestDay,day(-1));
    assert.ok(data.records.demands.every(r=>[0,1].includes(r.id%50)&&!r.sidDaily));
  },asMember);
  await measure('memberExperiment',work+'?view=member-experiment&id=1',data=>verifyExperiment(data.experiment),asMember);
  await request(work+'?view=member-experiment&id=2',{actor:member,status:404});
  await request(work,{actor:member,status:403,body:{revision,changes:[changed('demands',regular)]}});
  summary.checks.push('普通成员仅可读取授权项目，跨项目与写入被拒绝');
  const audit='/api/audit?demand=1';
  let cursor;
  await measure('audit',audit,data=>{
    assert.equal(data.events.length,50);
    assert.equal(data.next,data.events.at(-1).id);
    cursor=data.next;
  });
  const older=(await request(audit+'&before='+cursor)).data.events;
  assert.ok(older.length&&older.every(e=>e.id<cursor));
  summary.checks.push('十万条操作记录中的单需求分页');
  const edited=await editSeries('edit',regular,revision,versions[2]);
  const editedYear=await editSeries('editYear',annual,edited.revision,versions[1]);
  reopen();
  const fresh=(await request(work+'?view=work&series=1')).data;
  checkView('work',fresh);
  assert.equal(fresh.revision,summary.seed.revision+2*(samples+1));
  for(const {row} of [edited,editedYear]){
    assert.deepEqual(fresh.records.demands.find(r=>r.id===row.id),row);
  }
  summary.checks.push('常规与全年实验编辑、重复提交、陈旧版本冲突和重开后的分段数据保留');
  assert.equal(one('PRAGMA quick_check').quick_check,'ok');
  summary.environment.maxRssKiB=process.resourceUsage().maxRSS;
  summary.ok=true;
}
try{
  await run();
}catch(error){
  summary.failure=String(error.stack||error).slice(0,1600);
  process.exitCode=1;
}finally{
  db?.close();
  rmSync(scratch,{recursive:true,force:true});
}
const json=JSON.stringify(summary,null,2)+'\n';
if(output){
  mkdirSync(dirname(output),{recursive:true});
  writeFileSync(output,json);
}
process.stdout.write(json);

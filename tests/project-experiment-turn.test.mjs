import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {experiment,reviewHost,reviewRoster,json} from './review-fixture.mjs';

const question='这个实验表现怎么样？明天提醒我复核一下重复线索。';
const files=['experiment-core','revenue','segment-model','segments','did','group-report','experiments',
  'manual-tracking','analysis-templates','workflow','inspect','experiment-summary','experiment-report',
  'report-dates','report-review','segment-overview','standup','report-reference','project-writer','project-sense',
  'project-model-turn','project-recall','project-chat','project-experiment-turn'];
const scripts=files.map(file=>new vm.Script(readFileSync(new URL('../dist/'+file+'.js',import.meta.url),'utf8'),{filename:file}));
function view(row=experiment({did:false})){
  const access={demandVersions:{[row.id]:'v1'},assignmentPeople:[{id:'pm',label:'产品'}],
    preferenceOwner:JSON.stringify(['company-sso','pm'])};
  const c=vm.createContext({document:{addEventListener(){},querySelector(){return null;}},window:{addEventListener(){}},
    demoMode:false,companyId:'test',rows:[row],workspaceState:{access},companyProfile:{primary_metric:'cost',metricLabel:'消耗'},
    esc:String,reportToday:()=> '2025-01-10',activityUuid:()=>crypto.randomUUID(),projectProgress:{canCopy:()=>true},
    ProjectSpace:{userKey:()=>c.companyId+access.preferenceOwner},externalRequest:async()=>({runs:[]}),
    FlowMemoryStore:{open:()=>({expected:'v1',current:()=>true,load:async()=>({items:[],version:'v1',personal:false,archived:false})})}});
  for(const script of scripts)script.runInContext(c);
  vm.runInContext('experimentAnalysisMethod="ordinary"',c);
  return {c,row,access,api:c.ProjectExperimentTurn};
}
const plain=x=>JSON.parse(JSON.stringify(x));
const active=()=>true;

test('compound questions offer a draft only for a direct instruction, preserving existing routes',()=>{
  const {api}=view();
  const plan=api.parse(question),people=[{id:'pm',label:'同名'},{id:'rd',label:'同名'}];
  assert.equal(plan.question,'这个实验表现怎么样');
  const defaults=who=>plain(api.draft(plan.follow,{segment:2},people,who,'2026-12-31T16:10:00Z','2027-01-01'));
  assert.deepEqual(defaults('["company-sso","pm"]'),{action:'复核一下重复线索',owner:'pm',review:'2027-01-02'});
  for(const who of ['["local","pm"]','["company-sso","unknown"]',''])assert.equal(defaults(who).owner,'');
  assert.ok(api.parse('按我现在看的数据总结一下，明天提醒我核对重复线索').selected);
  assert.ok(api.parse('这个实验效果怎么样，帮我记个跟进').follow);
  for(const text of ['这个实验表现怎样？','不要提醒我复核','这个实验呢？如果明天提醒我复核，会怎样？',
    '这个实验表现怎样？等满三个完整日再提醒我复核','这个实验效果怎么样？不要明天提醒我复核'])
    assert.equal(api.parse(text)?.follow,undefined,text);
  for(const text of ['写一份实验周报','查一下历史实验数据','这个实验先不放量，等干预后满三个完整日再提醒我复核。','状态改为暂停','查文档里的实验结果','这条复核用了哪份数据？','实验已经结束了吗？','请整理实验项目要点','记进展 实验表现提升','实验状态怎么样？'])
    assert.equal(api.parse(text),undefined,text);
});

test('one filtered pair from raw SID days drives the report, local reply, model preview and one SQLite review',async t=>{
  const h=reviewHost(t);
  reviewRoster(h,[{subject:'pm',displayName:'产品'}]);
  const {c,row,api}=view({...experiment({did:false,places:['详情页','推荐卡']}),owner:'pm',owners:['pm']});
  for(const day of row.sidDaily)day.spend=day.placement==='详情页'&&day.date==='2025-01-06'&&day.sid.endsWith('-1')?40:10;
  await h.save(row);
  const plan=api.parse(question);
  const all=await api.read(row,plan);
  assert.match(all.evidence,/原值变化 \+50%/);
  assert.match(all.evidence,/对照 60 元 → 实验 1 90 元/);
  assert.match(all.evidence,/不同版位入组可能重叠/);
  const stage=c.activeSegment(row),scope=c.reportPlacementScope(c.companyId,row.id,stage);
  c.scope=scope;
  vm.runInContext('reportPlacementSelections.set(scope.key,["详情页"]);reportDates.set(scope,"ordinary",'+
    '{start:"2025-01-05",through:"2025-01-07",range:"filter",excluded:["2025-01-06"]})',c);
  const detail={querySelector:()=>null};
  const report=c.referenceSummary(row,stage,detail);
  c.ProjectWriter.capture(row,stage,detail);
  const turn=await api.read(row,plan);
  assert.deepEqual(turn.ref,report);
  assert.match(turn.evidence,/原值变化 0%/);
  assert.match(turn.evidence,/分流暂不能判断/);
  assert.match(turn.evidence,/计划估算变化 -33.33%/);
  assert.match(turn.evidence,/2 个完整日/);
  assert.match(turn.evidence,/排除 2025-01-06/);
  assert.match(turn.evidence,/探索性筛选/);
  assert.doesNotMatch(turn.evidence,/推荐卡|fixture-sid/);
  assert.match((await api.read(row,api.parse('本段全部数据表现如何'))).evidence,/\+50%/);
  api.prepare(row,turn,plan);
  assert.equal(turn.draft.owner,'pm');
  const preview=c.ProjectModelTurn.plan(row,[],[],turn.guard,false,turn);
  assert.ok(preview.message.includes(turn.evidence));
  assert.doesNotMatch(preview.message,/fixture-sid|不含实验结果|复核一下/);
  const input=structuredClone(row);
  let writes=0;
  c.databaseRecords=()=>[row];
  c.writeCollections=async({demands:[updated]})=>{
    writes++;await h.save(plain(updated));row.reportReferences=updated.reportReferences;
  };
  c.updateRowsFromDatabase=()=>{};
  await api.commit(row,turn,()=>false);
  assert.equal(writes,0);
  await Promise.all([api.commit(row,turn,active),api.commit(row,turn,active)]);
  const replay=await api.read(row,plan);api.prepare(row,replay,plan);
  await api.commit(row,replay,active);
  assert.equal(replay.duplicate,true);assert.equal(writes,1);
  const stored=(await json(h.call('/api/workspace'))).records.demands[0];
  assert.equal(stored.reportReferences.length,1);
  const [r]=stored.reportReferences;
  assert.equal(r.action,turn.saved.action);
  assert.equal(r.meeting,false);assert.equal(r.week,false);
  assert.deepEqual(r.lines,plain(report.lines));assert.deepEqual(r.period,plain(report.period));
  assert.deepEqual(stored.sidDaily,input.sidDaily);
  assert.deepEqual(stored.experimentArms,input.experimentArms);
});

test('data is isolated to the approved model turn, even when the model repeats it',async()=>{
  const {c,row,api}=view(),model=c.ProjectModelTurn;
  const plan=api.parse(question),sample=await api.read(row,plan);
  const emitted=[],turns=[{role:'user',content:question,label:'发给公司 AI'}];
  c.WorkAssistantAI={ready:()=>true,model:()=> 'offline',chat:async(...args)=>{
    emitted.push(args);return {answer:sample.evidence,model:'offline'};
  }};
  c.ProjectSync={reading:()=>()=>false};
  const args={row,notes:[],turns,active,experiment:sample,question:plan.question};
  const out=await model.request(args);
  assert.equal(emitted.length,1);
  assert.equal(emitted[0][1],model.plan(row,[],turns,sample.guard,false,sample).message);
  assert.doesNotMatch(JSON.stringify(emitted),/复核一下|重复线索|fixture-sid/);
  turns.push({role:'assistant',label:'公司 AI',content:out.answer,modelTurn:out.context});
  const next=model.plan(row,[],turns,model.live(row));
  assert.equal(next.previous.length,0);
  assert.doesNotMatch(next.message,/原值变化/);
  assert.throws(()=>model.plan(row,[],turns,model.live(row),false,{evidence:'数'.repeat(2201)}),/过长/);
  row.sidDaily.find(d=>d.date==='2025-01-05').spend=100;
  await assert.rejects(model.request(args),e=>e.notSent&&e.staleProject);
  assert.equal(emitted.length,1);
});

test('a newer project, segment, revoked member, company change and a closed dialog each block an old confirmation',async()=>{
  for(const scenario of ['version','segment','member','company','privacy','closed','access']){
    const {api,row,c,access}=view({...experiment({did:false}),owner:'pm',owners:['pm']});
    let writes=0;c.writeCollections=async()=>{writes++;};c.databaseRecords=()=>[row];c.updateRowsFromDatabase=()=>{};
    const plan=api.parse(question),value=await api.read(row,plan);
    api.prepare(row,value,plan);
    if(scenario==='version')access.demandVersions[1]='v2';
    if(scenario==='segment')row.segmentHistory=[{number:1,closed:'2025-01-08'}];
    if(scenario==='member')access.assignmentPeople=[];
    if(scenario==='company')c.companyId='other';
    if(scenario==='privacy')row.visibility='private';
    if(scenario==='access')c.FlowMemoryStore.open=()=>({load:async()=>{throw Object.assign(Error(),{status:403});}});
    if(scenario==='closed')await api.commit(row,value,()=>false);
    else await assert.rejects(api.commit(row,value,active),/变化|不在项目名单/);
    assert.equal(writes,0,scenario);
  }
});

test('external summary and scoped recheck read existing numbers only, rejecting late revisions and config changes',async()=>{
  const {c,row,api}=view();
  const run={...c.workspaceSegmentOverview(c.activeSegment(row)),aggregation:'source_group_mean',demand:1,segment:1,configVersion:'mock-1'};
  const reads=[];
  c.externalRequest=async(company,query)=>{
    assert.equal(company,'test');reads.push(query.view);
    return query.view==='summaries'?{runs:[run]}:run;
  };
  const value=await api.read(row,api.parse(question));
  assert.equal(value.ref.source,'external');
  assert.equal(value.ref.overviewVersion,'mock-1');
  assert.match(value.evidence,/组均值累计/);
  assert.doesNotMatch(value.evidence,/计划估算变化/);
  await api.recheck(row,value);
  run.configVersion='mock-2';
  await assert.rejects(api.recheck(row,value),/配置已变更/);
  run.configVersion='mock-1';run.overview.pairs[0].n--;
  await assert.rejects(api.recheck(row,value),/数据已变化/);
  assert.deepEqual(reads,['summaries','overview','overview','overview']);
});

test('DID follows the report for one and multiple placements, and a missing pair is never a zero',async()=>{
  for(const places of [['卡片'],['卡片','列表']]){
    const {api,c,row}=view(experiment({places}));
    vm.runInContext('experimentAnalysisMethod="did"',c);
    const sample=await api.read(row,api.parse(question));
    const detail={querySelector:()=>null},stage=c.activeSegment(row);
    const report=c.referenceSummary(row,stage,detail);
    assert.equal(sample.ref.method,'did');
    assert.match(sample.evidence,/干预前 3\/3 天 · 干预后 3\/3 天/);
    await api.recheck(row,sample);
    c.ProjectWriter.capture(row,stage,detail);
    const focused=await api.read(row,api.parse(question));
    assert.deepEqual(focused.ref.lines,report.lines);
  }
  const empty=view({...experiment({did:false}),sidDaily:[]});
  await assert.rejects(empty.api.read(empty.row,empty.api.parse(question)),/配对日/);
  const zeros=view();
  for(const d of zeros.row.sidDaily)d.spend=0;
  const zero=await zeros.api.read(zeros.row,zeros.api.parse(question));
  assert.match(zero.evidence,/0 元/);assert.match(zero.evidence,/暂无可比数据/);
});

test('missing paired days differ from a manual exclusion, and a sealed visit never selects the wrong segment',async()=>{
  const {row,api,c}=view(experiment({did:false,last:6}));
  const sample=await api.read(row,api.parse(question));
  assert.match(sample.evidence,/2 个完整日 · 可统计 3 天，缺 1 个配对日/);
  assert.doesNotMatch(sample.evidence,/探索性筛选/);
  const stage=c.activeSegment(row);
  c.ProjectWriter.capture(row,{...stage,number:9,closed:'2025-01-08'},{querySelector:()=>null});
  await assert.rejects(api.read(row,api.parse(question)),/上次查看的是第 9 段/);
  const current=await api.read(row,api.parse('本段全部数据表现如何'));
  assert.equal(current.ref.segment,1);
});

test('a request returning after a project switch or a source correction must not show the old analysis',async()=>{
  const {c,row,api}=view(),model=c.ProjectModelTurn;
  const plan=api.parse(question),sample=await api.read(row,plan);
  c.WorkAssistantAI={ready:()=>true,model:()=> 'offline',chat:async()=>{
    row.sidDaily.find(d=>d.date==='2025-01-06').spend=123;
    return {answer:'旧答案',model:'offline'};
  }};
  c.ProjectSync={reading:()=>()=>false};
  await assert.rejects(model.request({row,notes:[],turns:[],active,experiment:sample,question:plan.question}),/回答已收起/);
  c.companyId='other';
  assert.equal(api.markup(row,sample,0,()=>''),'');
});

test('a single placement DID overview keeps both comparisons through storage and recheck',async t=>{
  const h=reviewHost(t);reviewRoster(h,[{subject:'pm',displayName:'产品'}]);
  const {api,row,c}=view({...experiment({arms:3}),owner:'pm',owners:['pm']});
  await h.save(row);
  const plan=api.parse(question),sample=await api.read(row,plan);
  assert.match(sample.evidence,/实验 1 对比 对照.*相对净变化/);
  assert.match(sample.evidence,/实验 2 对比 对照.*相对净变化/);
  api.prepare(row,sample,plan);
  c.databaseRecords=()=>[row];c.updateRowsFromDatabase=()=>{};
  c.writeCollections=({demands:[updated]})=>h.save(plain(updated));
  await api.commit(row,sample,active);
  const stored=(await json(h.call('/api/workspace'))).records.demands[0],ref=stored.reportReferences[0];
  assert.equal(ref.basis,'overview');assert.deepEqual(ref.places,['卡片']);
  assert.deepEqual(plain(await c.recheckReferenceLines('test',row,c.activeSegment(row),ref)),ref.lines);
  for(const change of [{places:[]},{windowSpec:null},{period:null}]){
    const v={...stored,reportReferences:[{...ref,...change}]};
    await json(h.call('/api/workspace',{revision:2,changes:[{c:'demands',k:'1',v}]}),400);
  }
});

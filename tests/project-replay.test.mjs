import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewHost,experiment,day,json,sentence} from './review-fixture.mjs';
import {project,doc} from './history-fixture.mjs';
import {tickProjectReviews} from '../server/review-events.mjs';
import {agentApi} from '../server/agent.mjs';
import {projectClient} from '../adapters/project/client.mjs';

const path='/api/project-memory?view=reviews';
const prefix=id=>'/api/project-memory?id='+id;
const change=v=>({c:'demands',k:String(v.id),v});
const at=n=>Date.parse(day(n)+'T08:45:00+08:00');

// The truth table is specified independently of the evaluator. Each row says
// when the last required input first exists, including delays and corrections.
// Check the complete event ledger after *each* day, not just the final totals.
const oracle=[
  {date:9,id:2,segment:1,post:4},     // restore the missing denominator on D6
  {date:10,id:1,segment:1,post:5},    // baseline slot finally arrives
  {date:11,id:3,segment:2,post:3},    // new watch counts only D8,9,10
  {date:13,id:5,segment:1},           // same question and scope, ordering flips
  {date:26,id:9,segment:1,post:3}     // late project, D23,24,25
];

function sample(id,n){
  const did=id===1,arms=did?3:2,places=did?['卡片','列表']:['卡片'];
  const row={...experiment({did,arms,places,metric:id===2?'cpa':'cost',last:n-1,end:29}),id,title:'模拟项目 '+id};
  if(id===1){
    row.sidDaily=row.sidDaily.filter(r=>!(r.sid==='fixture-sid-2'&&r.placement==='列表'&&
      (r.date===day(2)&&n<10||r.date===day(6)&&n<9)));
    if(n>=12)row.title='调整名称，继续原策略';
  }
  if(id===2&&n<9)for(const r of row.sidDaily)if(r.date===day(6)&&r.sid==='fixture-sid-1')r.deep=0;
  if(id===3&&n>=7){
    row.segmentHistory=[{...sample(3,6),number:1,start:day(4),closed:day(7)}];
    row.sidStart=day(7);row.expStart=day(8);
    row.experimentArms[1].sid='fixture-replaced';
    row.sidDaily=row.sidDaily.filter(r=>r.date>=day(7)).map(r=>r.sid==='fixture-sid-1'?{...r,sid:'fixture-replaced'}:r);
  }
  if(id===7)row.sidDaily=row.sidDaily.filter(r=>r.sid!=='fixture-sid-0');
  if(id===8&&n>=7)row.analysisMetric='deep';
  if(id===9){
    row.sidStart=day(22);row.expStart=day(23);
    row.sidDaily=row.sidDaily.filter(r=>r.date>=day(22));
  }
  return row;
}

// A separate, ordinary experiment. The application derives each reported CPA
// from raw daily arm totals. No internal review helper computes expected values.
async function provider(h,app){
  await json(h.call('/api/agent/v1/connectors',{connector:app.id,enabled:true,generation:''}));
  const client=projectClient({...app,url:'https://demo.example'},(u,o)=>agentApi(new Request(u,o),h.db,h.env));
  const ctx=await client.context('5'),e=ctx.experiment;
  const values=(x,y)=>({'arm-1':x,'arm-2':y});
  const start=Date.now()-60000;
  const submit=(n,valid,question='acquisition')=>{
    const leadDays=[5,6,7].map(i=>({date:day(i),unlinked:0,conflicts:0,duplicates:0,
      groups:values({spend:1000,deep:15,valid:10},{spend:1100,deep:20,valid})}));
    const metric=key=>Object.fromEntries(e.arms.map(({id})=>{
      const sum=field=>leadDays.reduce((acc,d)=>acc+d.groups[id][field],0);
      return [id,sum('spend')/sum(key)];
    }));
    return client.analysis(ctx,{schemaVersion:1,configVersion:e.configVersion,demandId:'5',segment:e.segment,
      analysisId:'trial-'+n,generatedAt:new Date(start+n*100).toISOString(),question:{id:question,label:'线索质量'},
      skill:{id:'local-fixture',version:'1'},provenance:{provider:'demo',jobRef:'run-'+n,coverage:'complete',dataThrough:day(7)},
      scope:{...e.ordinary,placements:e.placements,armIds:e.arms.map(a=>a.id),aggregation:'pooled_weighted'},leadDays,
      facts:[{key:'valid-cpa',unit:'元',label:'有效 CPA',values:metric('valid')},{key:'cpa',unit:'元',label:'普通 CPA',values:metric('deep')}],
      qualityChecks:[{key:'dedup',label:'重复',unit:'条',value:0,status:'ok'}],limitations:[],inferences:[],recommendations:[]});
  };
  return submit;
}

test('thirty Beijing mornings from raw observations to project reminders, corrected evidence and linked memory',async t=>{
  const app={id:'replay',company:'default',token:crypto.randomUUID(),label:'模拟接入',demandIds:['5'],actions:['project.context.read','analysis.submit']};
  const h=reviewHost(t,{env:{FLOWDESK_AGENT_CONNECTORS:JSON.stringify([app]),FLOWDESK_HISTORY_POLICY:'{"default":{"corrections":true}}'}});
  const events=async()=>(await json(h.call(path))).items;
  const find=async id=>(await events()).find(x=>x.demand===id);
  const command=(id,p)=>h.command(p,undefined,undefined,id);
  const version=async id=>(await json(h.call(prefix(id)+'&view=versions'))).version;
  const watches=new Map();
  const watch=async id=>{
    const [,step]=await h.capture(id===1?sentence:'先不放量，等够三天再看',undefined,undefined,id);
    watches.set(id,step);
  };
  const respond=async(id,op,extra={},status=200)=>{
    const {eventId,version}=await find(id);
    return json(h.call(path,{eventId,version,op,...extra}),status);
  };
  const task=status=>{
    const {id,version}=watches.get(2),createdAt=new Date(at(9)).toISOString();
    return h.write([{c:'feedback',k:'check',v:{id:'check',demandId:2,text:'核对转化补数',owner:'',dueDate:'',meetingDate:day(9),
      meeting:'',status,createdAt,updatedAt:createdAt,updates:[],sourceMemory:{id,version}}}]);
  };
  const storeDecision=async receipt=>(await command(5,{op:'capture',analysisReceipt:receipt.id,
    parts:[{kind:'decision',text:'保留本入口，继续核对有效线索'}]})).items[0];
  const parent={...experiment({did:false}),id:5};
  for(const r of parent.sidDaily){
    const control=r.sid==='fixture-sid-0';
    r.spend=control?1000:1100;r.deep=control?15:20;
  }
  const citations=prefix(6)+'&view=citations',corrections=prefix(5)+'&view=corrections';
  const inbox='/api/project-memory?view=corrections&inbox=1';
  const cited=async()=>(await json(h.call(citations))).items[0].state;
  let submit,original,reversal,final,link,revision,oldWatch;
  const observed=new Set();
  const track=row=>{
    for(const r of row.sidDaily)observed.add(JSON.stringify([row.id,r.sid,r.placement,r.date]));
    return change(row);
  };
  track(parent);
  let examined=0,inserted=0,restarts=0,passes=0;
  for(let n=1;n<=30;n++){
    const ids=n>=22?[1,2,3,4,7,8,9]:[1,2,3,4,7,8];
    await h.write(ids.map(id=>track(sample(id,n))));
    if(n===5)for(const id of ids)await watch(id);
    if(n===6)await command(4,{op:'withdraw',id:watches.get(4).id,baseVersion:1});
    if(n===7){oldWatch=watches.get(3);await watch(3);}
    if(n===8){
      await h.save(parent);await h.save(project(6));
      submit=await provider(h,app);
      original=await submit(8,12);
      watches.set(5,await storeDecision(original));
    }
    if(n===11)await submit(n,7,'other-question');
    if(n===13)reversal=await submit(n,9);
    if(n===15)final=await submit(n,8);
    if(n===17){
      link=await storeDecision(final);
      const parentVersion=await version(5),demandVersion=await version(6);
      const {edge}=await json(h.call(prefix(6)+'&view=lineage',{op:'link',parent:'5',parentVersion,demandVersion}));
      await json(h.call(citations,{op:'cite',edge,parentVersion,demandVersion,doc:doc.id,edition:1,thread:link.id,version:1}));
    }
    if(n===21)await h.save({...parent,state:'已结束'});
    if(n===22)await watch(9);
    if([7,10,13,19,24,29].includes(n)){h.restart();restarts++;}

    // Retry the same logical morning, including zero-event days. The second
    // pass must not turn a missing input into evidence or repeat a receipt.
    for(const offset of [0,60000]){
      const stats=await tickProjectReviews(h.db,h.env,at(n)+offset);
      assert.equal(stats.errors,0,'D'+n);
      passes++;examined+=stats.examined;inserted+=stats.created;
      const rows=h.sql(`SELECT m.demand id, m.thread, e.created, e.evidence
        FROM project_review_events e JOIN project_memory m ON m.seq=e.memory_seq ORDER BY e.seq`);
      const wanted=oracle.filter(x=>x.date<=n);
      assert.deepEqual(rows.map(r=>[r.id,r.created]),wanted.map(x=>[x.id,new Date(at(x.date)).toISOString()]),'event ledger on D'+n);
      for(const [i,r] of rows.entries()){
        assert.equal(r.thread,watches.get(r.id).id);
        assert.notEqual(r.thread,oldWatch?.id);
        const evidence=JSON.parse(r.evidence);
        assert.equal(evidence.segment??evidence.coverage.segment,wanted[i].segment);
        if(r.id===5)assert.equal(evidence.type,'analysis_change');
        else{
          assert.equal(evidence.coverage.pairedDays,wanted[i].post);
          assert.equal(evidence.coverage.pairedThrough,day(wanted[i].date-1));
        }
        if(r.id===1)assert.equal(evidence.coverage.baselineDays,3);
      }
    }

    if(n===9)await task('待跟进');
    if(n===10){
      await task('已处理');
      assert.equal(await find(2),undefined);
      assert.equal((await respond(1,'snooze')).disposition,'snoozed');
    }
    if(n===11){
      assert.equal((await respond(1,'restore')).disposition,'open');
      await respond(3,'ignore');
    }
    if(n===12)await respond(1,'ignore');
    if(n===13){
      const c=(await find(5)).evidence.comparison;
      assert.equal(c.original.id,original.id);assert.equal(c.latest.id,reversal.id);
      assert.deepEqual(c.changes.map(x=>x.key),['valid-cpa']);
    }
    if(n===15){
      assert.equal((await find(5)).evidence.newer,true);
      await respond(5,'acknowledge',{receipt:reversal.id},409);
      assert.equal((await respond(5,'acknowledge',{receipt:final.id})).disposition,'reviewed');
    }
    if(n===23){
      revision={op:'revise',thread:link.id,version:1,receipt:final.id,demandVersion:await version(5),
        base:0,key:'valid-cpa',values:{'arm-1':100,'arm-2':1100/13},sourceVersion:'recount-1'};
      assert.equal((await json(h.call(corrections,revision))).replayed,false);
    }
    if(n===24){
      assert.equal((await json(h.call(corrections,revision))).replayed,true);
      assert.equal(await cited(),'pending');
      assert.equal((await json(h.call(inbox))).total,1);
    }
    if(n===25){
      const {key,values,sourceVersion,...base}=revision;
      await json(h.call(corrections,{...base,op:'maintain',base:1,reason:'仅保留在原入口'}));
      assert.equal(await cited(),'reviewed');
    }
    if(n===27){
      await json(h.call(corrections,{...revision,base:1,sourceVersion:'recount-2',values:{'arm-1':100,'arm-2':1100/7}}));
      assert.equal(await cited(),'pending');
    }
    if(n===28){
      const {key,values,sourceVersion,...base}=revision;
      await json(h.call(corrections,{...base,op:'withdraw',base:2}));
    }
    if(n>=28){
      assert.equal(await cited(),'withdrawn');assert.equal((await json(h.call(inbox))).total,0);
    }
  }
  assert.equal(inserted,oracle.length);
  assert.deepEqual((await events()).map(e=>[e.demand,e.disposition]),[[9,'open'],[3,'ignored'],[1,'ignored']]);
  assert.equal((await json(h.call(path+'&summary=1'))).pending,1);
  assert.equal(h.sql('SELECT COUNT(*) n FROM project_corrections')[0].n,2);
  assert.equal(h.sql('SELECT COUNT(*) n FROM agent_suggestions')[0].n,0);
  const preserved=JSON.parse(h.sql('SELECT payload FROM project_analysis WHERE receipt=?',final.id)[0].payload);
  assert.equal(preserved.leadDays[0].groups['arm-2'].valid,8);
  const actual=h.sql(`SELECT m.demand id,e.created FROM project_review_events e
    JOIN project_memory m ON m.seq=e.memory_seq`).map(r=>r.id+'@'+r.created);
  const unique=new Set(actual),expected=new Set(oracle.map(e=>e.id+'@'+new Date(at(e.date)).toISOString()));
  const counts={missed:expected.difference(unique).size,unexpected:unique.difference(expected).size,repeated:actual.length-unique.size};
  t.diagnostic(JSON.stringify({days:30,projects:9,restarts,passes,examined,observations:observed.size,expected:expected.size,inserted,...counts}));
  assert.deepEqual(counts,{missed:0,unexpected:0,repeated:0});
});

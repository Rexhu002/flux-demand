import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openDatabase} from '../server/sqlite.mjs';
import {workbenchApi} from '../server/member-access.mjs';

const template=readFileSync(new URL('../dist/workspace.md',import.meta.url),'utf8');
const date='2026-03-12',at=date+'T08:00:00.000Z';
const change=(c,v)=>({c,k:String(v.id),v});

// Both companies deliberately reuse demand, follow-up, report and delivery request IDs.
function project(label,lead){
  const review={id:'review',at,date,review:'2026-03-15',owner:lead,action:label+'复查',segment:1,source:'workspace',
    method:'ordinary',meeting:true,week:true,result:'',state:'open',places:[],lines:[]};
  return {id:41,title:label+'排序',owner:lead,owners:[lead],engineers:['dev'],cat:'广告体验',priority:'P1 高',
    state:'实验中',created:at,updated:at,logs:[],analysisMetric:'ctr',placements:['导航'],
    reportReferences:[review,{...review,id:'delivery',owner:'dev',action:label+'仅研发跟进'}],
    sidDaily:[{sid:label+'组',date:'2026-03-11',placement:'导航',impressions:100,clicks:9,spend:18,deep:1,updatedAt:at}]};
}
function followup(row,text){
  const {id:ref,owner,action}=row.reportReferences[0];
  return {appendFollowup:{id:row.id,ref,owner,action,key:'note-1',note:text,expectedState:'open',state:'waiting'}};
}
function delivery(snapshot,end){
  return {revision:snapshot.revision,demandVersion:snapshot.access.demandVersions[41],previousDates:['',''],
    deliveryUpdate:{id:41,planStart:'2026-03-13',planEnd:end}};
}
function report(row){
  return {appendReport:{id:'standup',mode:'standup',scope:'全部',start:date,end:date,sinceAt:null,
    observedThroughAt:at,savedAt:at,demandIds:[row.id],markdown:'### AD-'+row.id+' '+row.title}};
}

test('collaboration across two companies preserves concurrent edits, retries, private projections and independent revocation',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'flowdesk-collaboration-')),file=join(dir,'workspace.sqlite');
  const connect=()=>[openDatabase(file),openDatabase(file)];
  let connections=connect();
  const close=()=>connections.forEach(db=>db.close());
  t.after(()=>{close();rmSync(dir,{recursive:true,force:true});});
  const restart=()=>{close();connections=connect();};
  const owner={issuer:'local',subject:'owner',owner:true};
  const actor=subject=>({issuer:'company-sso',subject});
  const pm=actor('pm'),member=actor('member'),dev=actor('dev');
  const alpha='default',beta=crypto.randomUUID();
  function client(company,who){
    // Use independent SQLite connections for engineering and the project manager.
    const dbIndex=who===dev?1:0;
    async function call(path,body,key){
      const url=new URL('/api/'+path,'https://local.test');
      url.searchParams.set('company',company);
      const init=body?{method:'POST',headers:{'Content-Type':'application/json',...(key?{'Idempotency-Key':key}:{})},
        body:JSON.stringify(body)}:{};
      return workbenchApi(new Request(url,init),connections[dbIndex],{},template,who);
    }
    const request=async(path,body,status=200,key)=>{
      const response=await call(path,body,key);
      const result=await response.json();
      assert.equal(response.status,status,[who.subject,company,path,result.error].filter(Boolean).join(' / '));
      return result;
    };
    return {
      request,
      read:(query='',status)=>request('workspace'+query,undefined,status),
      save:(body,status,key)=>request('workspace',body,status,key),
      async dropReceipt(body,key){
        const response=await call('workspace',body,key);
        assert.equal(response.status,body.appendReport?201:200);
        await response.body.cancel(); // No acknowledgement or new version reaches the editing client.
      }
    };
  }
  const rootA=client(alpha,owner),rootB=client(beta,owner),pmA=client(alpha,pm),pmB=client(beta,pm);
  const memberA=client(alpha,member),devA=client(alpha,dev),devB=client(beta,dev);
  await rootA.request('companies',{id:beta,version:0,markdown:template.replace(/^company: .+$/m,'company: 乙公司')});
  const grant=(root,revision,user,roleId)=>root.request('team-access',{revision,operation:{
    type:'saveMember',id:user.subject,subject:user.subject,displayName:user.subject,roleId,
    demandIds:roleId==='engineer'?[41]:[],revenueScopes:[],expiresAt:null}});
  await grant(rootA,0,pm,'system:admin');
  await grant(rootA,1,member,'system:member');
  await grant(rootA,2,dev,'engineer');
  await grant(rootB,0,pm,'system:member');
  await grant(rootB,1,dev,'engineer');
  const a=project('甲',member.subject),b=project('乙',pm.subject);
  const other={id:42,title:'独立需求',owner:'pm',cat:a.cat,priority:a.priority,state:'开发中',created:at,updated:at,logs:[]};
  const feedback={id:'feedback',meetingDate:date,meeting:'',dueDate:'',owner:'',status:'待跟进',
    text:'甲关联反馈',updates:[],createdAt:at,updatedAt:at,demandId:41};
  await pmA.save({revision:0,changes:[change('demands',a),change('demands',other),change('feedback',feedback)]});
  await rootB.save({revision:0,changes:[change('demands',b)]});
  const timeline='?view=member-timeline&id=41',experiment='?view=member-experiment&id=41';
  const reportView='?view=report&id=standup',reporting='?view=reporting&series=1';
  const assigned=await memberA.read();
  assert.deepEqual(assigned.records.demands.map(row=>row.id),[41]);
  assert.deepEqual(assigned.records.demands[0].reviews.map(r=>r.action),['甲复查']);
  assert.equal((await memberA.read(experiment)).experiment.analysisMetric,'ctr');
  assert.equal((await pmB.read(experiment)).experiment.sidDaily[0].sid,'乙组');
  await client(beta,member).read('',403);
  await pmB.save(followup(b,'不可编辑'),403);
  await memberA.save(report(a),403);
  await devA.save(followup(a,'不可编辑'),403);
  const initial=await devA.read();
  assert.deepEqual(initial.records.demands.map(row=>row.id),[41]);
  assert.doesNotMatch(JSON.stringify(initial),/甲复查|甲关联反馈|sidDaily/);

  // The two clients start from the same revision and lose all three acknowledgements.
  const dates=delivery(initial,'2026-03-18'),note=followup(a,'甲已核对');
  await Promise.all([pmA.dropReceipt(note),devA.dropReceipt(dates,'schedule-1')]);
  await pmA.dropReceipt(report(a));
  restart();
  const committed=await pmA.read();
  assert.equal(committed.revision,3);
  await devA.save(dates,200,'schedule-1');
  await pmA.save(note);
  assert.equal((await pmA.save(report(a))).added,false);
  await devA.save(delivery(initial,'2026-03-25'),409,'stale-schedule');
  await pmA.save(followup(a,'覆盖原备注'),409);
  const current=await pmA.read();
  assert.deepEqual(current.records,committed.records);
  assert.equal(current.revision,committed.revision);
  const live=current.records.demands.find(r=>r.id===41);
  assert.equal(live.planEnd,dates.deliveryUpdate.planEnd);
  assert.deepEqual(live.sidDaily,a.sidDaily);
  assert.deepEqual(live.reportReferences[0].notes.map(n=>n.text),['甲已核对']);
  const reviews=(await memberA.read(timeline)).reviews;
  assert.deepEqual(reviews.map(r=>[r.action,r.result,r.state]),[['甲复查','甲已核对','waiting']]);
  const audit=await pmA.request('audit?demand=41');
  assert.equal(audit.events.filter(e=>e.requestId==='schedule-1'&&e.action==='demand.schedule').length,1);

  // The same engineer and retry key are valid in a second company, with different data.
  await devB.save(delivery(await devB.read(),'2026-03-19'),200,'schedule-1');
  await rootB.save(followup(b,'乙已核对'));
  await rootB.save(report(b),201);
  const betaBefore=await rootB.read();
  assert.equal(betaBefore.records.demands[0].planEnd,'2026-03-19');
  assert.equal((await pmB.read(timeline)).reviews[0].result,'乙已核对');
  assert.equal((await rootB.read(reportView)).record.markdown,report(b).appendReport.markdown);

  // Warm projections on a second account, then restrict a previously shared demand.
  await pmA.save({appendReport:{...report(other).appendReport,id:'unrelated'}},201);
  for(const query of [reporting,'?view=work&series=1','?view=home&series=1']){
    assert.ok((await rootA.read(query)).records.demands.some(r=>r.id===41));
  }
  assert.equal((await rootA.read(reportView)).record.markdown,report(a).appendReport.markdown);
  const restrict=(revision,visibility)=>pmA.save({revision,changes:[change('demands',{...live,visibility})]});
  await restrict(current.revision,'private');
  for(const query of ['',reporting,'?view=work&series=1','?view=home&series=1']){
    const hidden=await rootA.read(query);
    assert.deepEqual(hidden.records.demands.map(r=>r.id),[42]);
    assert.doesNotMatch(JSON.stringify(hidden.records),/甲排序|甲关联反馈|甲复查|甲已核对|甲组/);
  }
  assert.deepEqual((await rootA.read('?view=report-index')).reports.map(r=>r.id),['unrelated']);
  await rootA.read(reportView,404);
  await rootA.request('audit?demand=41',undefined,403);
  assert.equal((await pmA.read(reportView)).record.markdown,report(a).appendReport.markdown);
  for(const viewer of [memberA,devA])assert.deepEqual((await viewer.read()).records.demands,[]);
  await memberA.read(timeline,404);
  await memberA.read(experiment,404);
  await rootA.save(note,404);

  // Restore sharing, then revoke only the Alpha grant. Old receipts cannot revive it.
  await restrict((await pmA.read()).revision,'workspace');
  assert.equal((await memberA.read(timeline)).reviews[0].result,'甲已核对');
  assert.equal((await rootA.read(reportView)).record.id,'standup');
  const pending=await devA.read();
  await rootA.request('team-access',{revision:3,operation:{type:'removeMember',id:'dev'}});
  restart();
  await devA.read('',403);
  await devA.save(dates,403,'schedule-1');
  await devA.save({revision:pending.revision,deliveryUpdate:{id:41,planStart:'',planEnd:''}},403,'pending');
  await devA.request('audit?demand=41',undefined,403);
  assert.equal((await pmA.read()).records.demands.find(r=>r.id===41).planEnd,'2026-03-18');
  assert.deepEqual((await devA.request('companies')).companies.map(c=>c.id),[beta]);
  assert.equal((await devB.read()).records.demands[0].planEnd,'2026-03-19');
  assert.deepEqual((await rootB.read()).records,betaBefore.records);
});

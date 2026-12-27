import test from 'node:test';
import assert from 'node:assert/strict';
import {agentApi} from '../server/agent.mjs';
import {experiment,day,json} from './review-fixture.mjs';
import {setup,registry,later,manual} from './review-directory.mjs';

const selection=(...ids)=>({items:ids.map(demandId=>({demandId}))});
const endpoint='/api/agent/v1/projects/review-report';
const version='0'.repeat(64);
const stale={status:409};
const invalid={cliCode:'INVALID_ARGUMENT'};
const damaged={cliCode:'REPORT_INVALID'};
const noPrivate=answer=>assert.doesNotMatch(JSON.stringify(answer),
  /先不放量|等够三天|等研发确认|fixture-sid|样例策略|private_to|disposition|watchKey|ticket|checkpoint|leadBasis|overviewKey|profile|d\.payload|fingerprint|eventId/);
const post=(h,body,extra='')=>agentApi(new Request('https://local.test'+endpoint+extra,{
  method:'POST',headers:{authorization:'Bearer '+JSON.parse(h.env.FLOWDESK_AGENT_CONNECTORS)[0].token,
    'content-type':'application/json'},body:JSON.stringify(body)}),h.db,h.env);

test('one selected read beyond the three previews and first page, exact ordinary and DID comparisons, no writes',async t=>{
  const h=await setup(t,8,'team',['project.memory.lookup']);
  const did={...experiment({arms:3,metric:'ctr',places:['推荐卡','附近']}),id:6,title:'卡片排序'};
  for(const d of did.sidDaily)if(d.date>day(4))d.clicks+=Number(d.sid.at(-1))*20;
  const plain={...experiment({did:false,metric:'deep'}),id:7,title:'线索质量'};
  for(const d of plain.sidDaily)d.deep=d.sid.endsWith('0')?10:12;
  await h.save(did,'team');await h.save(plain,'team');
  for(let i=1;i<=8;i++)await h.capture(i);
  const calls=[],send=(url,opts)=>{
    calls.push([url.pathname,opts.method,JSON.parse(opts.body)]);
    return agentApi(new Request(url,opts),h.db,h.env);
  };
  const app=h.client(0,undefined,'reader-a'),client=h.client(0,send);
  const from=await app.reviewInbox({start:true});
  assert.equal(from.previewCount,3);
  const before=h.sql('SELECT total_changes() n');
  const ids=['7','6','8','5','2','1','3','4'];
  const report=await client.reviewReport({from,ids});
  assert.deepEqual(calls,[[endpoint,'POST',{schemaVersion:1,items:ids.map(demandId=>({
    demandId,revision:from.items.find(r=>r.demandId===demandId).revision}))}]]);
  assert.equal(report.state,'draft');assert.equal(report.requiresHumanDecision,true);noPrivate(report);
  assert.deepEqual(report.items.map(i=>i.demandId),ids);
  const [ordinary,net]=report.items;
  assert.deepEqual(ordinary.figures.comparisons,[{control:1,treatment:1,controlValue:30,treatmentValue:36,relative:20}]);
  assert.equal(ordinary.figures.plan,'unequal');
  assert.deepEqual(ordinary.figures.groups.map(g=>g.plannedPercent),[40,60]);
  assert.equal(net.coverage.baselineDays,3);assert.equal(net.coverage.pairedDays,3);
  assert.deepEqual(net.figures.comparisons.map(p=>p.effect),[2,4]);
  for(const item of report.items){
    const trace=await app.reviewTrace(item.demandId);
    assert.equal(trace.traceRevision,item.traceRevision);
    assert.deepEqual(trace.draft.facts.comparisons,item.figures.comparisons);
    assert.deepEqual(trace.draft.limitations,item.figures.limitations);
  }
  assert.match(report.text,/相对变化 \+20\.00%/);assert.match(report.text,/净变化 \+2\.00 个百分点/);
  assert.match(report.text,/净变化 \+4\.00 个百分点/);assert.match(report.text,/未做分流折算/);
  assert.match(report.text,/未核实平行趋势/);
  assert.match(report.text,/缺少完整的实际入组证据/);assert.match(report.text,/推荐卡、附近/);
  assert.deepEqual(h.sql('SELECT total_changes() n'),before);
  h.restart();
  assert.deepEqual(await client.reviewReport({verify:report}),report);
  assert.deepEqual(calls[1][2].revision,report.revision);
  assert.doesNotMatch(JSON.stringify(calls[1][2]),/text|title|figures|signature|choices|leads/);
  const again=await app.reviewInbox({state:from.state});
  assert.equal(again.totals.pending,8);assert.equal(again.freshCount,0);
});

test('choose every ambiguous watch explicitly, including an older one, without leaking a partial report',async t=>{
  const h=await setup(t,3);
  const [,earliest]=await h.capture(1);
  await h.capture(1);await h.capture(1,manual);await h.capture(1,later);
  await h.capture(2);await h.capture(3);await h.capture(3,later);
  const c=h.client(),read=c.reviewReport,from=await c.reviewDaily();
  const choose=await read({from,ids:['3','2','1']});
  assert.equal(choose.state,'choose');assert.equal(choose.items[2].choices.length,4);
  for(const row of choose.items){assert.ok(!('figures' in row));assert.ok(!('coverage' in row));}
  assert.doesNotMatch(choose.text,/相对净变化|推算日均/);noPrivate(choose);
  await assert.rejects(read({verify:choose}),damaged);
  for(const picks of [{1:4},{1:4,2:1,3:1},{1:0,3:1},{1:4,3:3},{1:2,3:'1'}])
    await assert.rejects(read({choose,picks}),invalid);
  const d=await read({choose,picks:{3:1,1:4}});
  assert.equal(d.state,'draft');assert.equal(d.items[2].selected.note.id,earliest.id);
  assert.match(d.text,/含研发确认/);assert.match(d.text,/最近目标 5 天/);
  assert.equal(d.items[0].state,'waiting');assert.equal(d.items[0].figures,null);
  assert.match(d.text,/3\/5 天/);assert.equal(d.items[1].state,'ready');
  const held=await read({choose,picks:{3:2,1:2}});
  assert.equal(held.items[2].state,'manual');assert.equal(held.items[2].figures,null);
  assert.match(held.text,/研发确认待核实/);
  assert.deepEqual(await read({verify:d}),d);
  await h.capture(1,later);
  await assert.rejects(read({choose,picks:{1:4,3:2}}),stale);
  await assert.rejects(read({verify:d}),stale);
  await assert.rejects(read({from,ids:['1']}),stale);
});

test('missing baseline, zeros, changed segment, missing rule, private and inactive remain distinct',async t=>{
  const h=await setup(t,4);
  const r=h.rows[0],row={...experiment({did:false}),id:2};
  for(const d of row.sidDaily)if(d.sid.endsWith('0'))d.spend=0;
  await h.save(row);
  await h.capture(1);await h.capture(2);await h.capture(3);
  const changed=h.rows[2];await h.save({...changed,segmentHistory:[{...changed,number:1,closed:day(7)}],sidStart:day(7),expStart:day(8),expEnd:day(9)});
  await h.save({...r,sidDaily:r.sidDaily.filter(x=>x.date!==day(2)||x.sid.endsWith('0'))});
  const read=h.client().reviewReport,request=selection('1','2','3','4'),draft=await read(request);
  assert.deepEqual(draft.items.map(i=>i.state),['waiting','ready','paused','no_rule']);
  const [base,ordinary,paused,none]=draft.items;
  assert.equal(base.coverage.pairedDays,3);assert.equal(base.coverage.baselineDays,2);
  assert.equal(base.figures,null);assert.equal(paused.figures,null);assert.equal(none.figures,null);
  assert.equal(ordinary.figures.comparisons[0].controlValue,0);assert.equal(ordinary.figures.comparisons[0].relative,null);
  assert.match(draft.text,/对照值为零/);assert.match(draft.text,/DID 基线期.*2025-01-02/);
  assert.match(draft.text,/已切换分段/);assert.match(draft.text,/没有可追溯的共享复核约定/);
  await h.save(r);await assert.rejects(read({verify:draft}),stale);
  const current=await read(request);assert.equal(current.items[0].state,'ready');
  for(const patch of [{visibility:'private'},{state:'暂停'},{archived:true}]){
    await h.save({...h.rows[3],...patch});
    await assert.rejects(read(request),{status:404});
    await assert.rejects(read({verify:current}),{status:404});
  }
});

test('selected projects only, exact evidence versions, no reusing a different title or a withdrawn decision',async t=>{
  const h=await setup(t,3),[decision]=await h.capture(1);
  await h.capture(2);await h.capture(3);
  const c=h.client(),request=selection('1','2'),draft=await c.reviewReport(request);
  await h.save({...h.rows[2],title:'未选中项目改名'});
  assert.deepEqual(await c.reviewReport({verify:draft}),draft);
  await h.save({...h.rows[0],title:'新名称'});
  await assert.rejects(c.reviewReport({verify:draft}),stale);
  const named=await c.reviewReport(request),row=structuredClone(h.rows[1]);
  row.sidDaily.find(x=>x.date===day(7)&&x.sid.endsWith('1')).spend+=30;
  await h.save(row);await assert.rejects(c.reviewReport({verify:named}),stale);
  const revised=await c.reviewReport(request);
  assert.notDeepEqual(revised.items[1].figures,named.items[1].figures);
  await h.command({op:'withdraw',id:decision.id,baseVersion:decision.version});
  await assert.rejects(c.reviewReport({verify:revised}),stale);
  const current=await c.reviewReport(request);
  assert.equal(current.items[0].selected.decision,null);assert.match(current.text,/本条没有同次记录的决定/);
});

test('the single final statement catches changes to an earlier project during the last read',async t=>{
  const h=await setup(t,3,'team');
  const [,n]=await h.capture(1);await h.capture(2);await h.capture(3);
  const prepare=h.db.prepare;
  let blocked=false;
  h.db.prepare=sql=>{
    if(!sql.startsWith('SELECT 1 WHERE EXISTS'))return prepare(sql);
    h.db.prepare=prepare;
    return {bind:(...args)=>({all:async()=>{
      await h.command({op:'withdraw',id:n.id,baseVersion:n.version},h.actor,'team',1);
      blocked=true;
      return prepare(sql).bind(...args).all();
    }})};
  };
  await assert.rejects(h.client().reviewReport(selection('1','2','3')),stale);
  assert.ok(blocked);
});

test('tenant, consent, link and pointers are all checked, even when the caller supplies a previous report',async t=>{
  const h=await setup(t,2),[,note]=await h.capture(1);
  await h.capture(2);
  const c=h.client(),input=selection('1','2'),draft=await c.reviewReport(input);
  const pack={schemaVersion:1,revision:draft.revision,items:draft.items.map(({demandId,revision,traceRevision})=>
    ({demandId,revision,traceRevision}))};
  const response=await post(h,pack);
  assert.equal(response.headers.get('Cache-Control'),'no-store');
  assert.equal((await json(response)).text,draft.text);
  for(const change of [{revision:version},{items:[...pack.items].reverse()},{items:pack.items.slice(0,1)}])
    await json(post(h,{...pack,...change}),409);
  await json(post(h,pack,'?notes=1'),422);await json(post(h,pack,'?company=other'),401);
  const wrong={...pack.items[1],note:{id:note.id,version:note.version}};
  await json(post(h,{schemaVersion:1,items:[wrong]}),409);
  await json(h.call(endpoint,pack),403);
  await assert.rejects(h.client(1).reviewReport({verify:draft}),damaged);
  await assert.rejects(h.client(1).reviewReport({items:pack.items}),stale);
  await assert.rejects(h.client(2).reviewReport(input),{status:403});
  await assert.rejects(c.reviewReport(selection('1','88')),{status:404});
  const {generation}=(await json(h.call(registry))).connectors.find(x=>x.id==='kit');
  await json(h.call(registry,{connector:'kit',enabled:false,generation}));
  await assert.rejects(c.reviewReport({verify:draft}),{status:401});
});

test('no unselected prose, cross-instance drafts, malformed or repeated pointers and no silent fallbacks',async t=>{
  const h=await setup(t,2),[,note]=await h.capture(1);
  await h.capture(1,later);await h.capture(2);
  const app=h.client(),choose=await app.reviewReport(selection('1'));
  const doc=await app.reviewReport(selection('2')),from=await app.reviewDaily();
  const signed={...choose,items:[...choose.items,{demandId:'2'}]};
  let calls=0;
  const offline=h.client(0,()=>{calls++;});
  const invalidRows=[[],[{demandId:1}],selection('1','1').items,
    Array.from({length:9},(_,i)=>({demandId:String(i+1)})),
    [{demandId:'1',revision:'bad'}],[{demandId:'1',notes:true}],
    [{demandId:'1',note:{id:note.id,version:1}}],[{demandId:'1',traceRevision:version}],
    [{demandId:'1',revision:version,note:{id:note.id,version:'1'}}],
    [{demandId:'1',revision:version,note:{id:note.id,version:1,text:'not allowed'}}]];
  for(const items of invalidRows){
    await assert.rejects(offline.reviewReport({items}),invalid);
    await json(post(h,{schemaVersion:1,items}),422);
  }
  for(const p of [{schemaVersion:2},{notes:true},{revision:version},{items:null},{text:'do not send'}])
    await json(post(h,{schemaVersion:1,items:selection('1').items,...p}),422);
  for(const variant of [{...doc,text:'外部替换'},{...doc,revision:version},{...doc,signature:'x'},choose])
    await assert.rejects(offline.reviewReport({verify:variant}),damaged);
  await assert.rejects(offline.reviewReport({choose:signed,picks:{1:1}}),damaged);
  for(const wrong of [{...from,company:'other'},{...from,view:'projects'},{...from,items:[...from.items,...from.items]},doc])
    await assert.rejects(offline.reviewReport({from:wrong,ids:['2']}),invalid);
  assert.equal(calls,0);
});

test('the client rejects missing pairs, wrong methods and swapped labels or scopes in an incompatible response',async t=>{
  const h=await setup(t,2),input=selection('1','2');
  await h.capture(1);await h.capture(2);
  const {signature,...doc}=await h.client().reviewReport(input);
  for(const edit of [
    p=>p.items.pop(),p=>p.items.reverse(),p=>p.items[0].coverage.method='ordinary',
    p=>p.items[0].figures.comparisons.pop(),p=>p.items[0].figures.limitations=[],
    p=>p.items[0].coverage.gaps.push('BASELINE_GAP'),p=>p.items[0].figures.leads.state='matched',
    p=>p.items[0].selected=null,p=>p.scope='personal',p=>p.requiresHumanDecision=false,
    p=>p.items[0].traceRevision='bad',p=>p.state='choose'
  ]){
    const altered=structuredClone(doc);edit(altered);
    await assert.rejects(h.client(0,()=>Response.json(altered)).reviewReport(input));
  }
});

test('refresh reuses exact watches across changed order and identifies only changed projects, never old numbers',async t=>{
  const h=await setup(t,4);
  const [,n]=await h.capture(1);
  await h.capture(1,later);await h.capture(2);await h.capture(3);await h.capture(4);
  const calls=[];
  const read=h.client(0,(url,opts)=>{
    calls.push(JSON.parse(opts.body));
    return agentApi(new Request(url,opts),h.db,h.env);
  }).reviewReport;
  const choose=await read(selection('1','2','4','3'));
  const draft=await read({choose,picks:{1:2}});
  const original=JSON.stringify(draft);
  await h.capture(1,manual);
  await h.save({...h.rows[1],title:'换个标题'});
  const row=structuredClone(h.rows[2]);
  row.sidDaily.find(d=>d.date===day(6)&&d.sid.endsWith('1')).spend+=9;
  await h.save(row);
  await assert.rejects(read({verify:draft}),stale);
  calls.length=0;
  const revised=await read({refresh:draft});
  assert.equal(calls.length,2);assert.equal(revised.items[0].selected.note.id,n.id);
  assert.equal(revised.items[0].state,'ready');assert.match(revised.text,/含研发确认/);
  assert.deepEqual(revised.updates.items,[
    {demandId:'1',reasons:['约定与决定']},{demandId:'2',reasons:['项目名称']},{demandId:'3',reasons:['主指标读数']}]);
  assert.doesNotMatch(JSON.stringify(calls),/title|text|ticket|reasons|figures|signature|changes|controls/);
  assert.equal(JSON.stringify(draft),original);
  assert.deepEqual(await read({verify:revised}),revised);
  await assert.rejects(read({verify:{...revised,updates:{items:[]}}}),damaged);
  assert.deepEqual((await read({refresh:revised})).updates.items,[]);
  await h.command({op:'withdraw',id:n.id,baseVersion:n.version});
  await assert.rejects(read({refresh:revised}),{cliCode:'REPORT_RESELECT'});
  await h.save({...h.rows[3],visibility:'private'});
  await assert.rejects(read({refresh:revised}),{status:404});
});

test('refresh never takes a different single rule or reuses old consent, even for the same reader token',async t=>{
  const h=await setup(t,2),read=h.client().reviewReport;
  const [,old]=await h.capture(1);
  const first=await read(selection('1','2'));
  await h.capture(2);
  await assert.rejects(read({refresh:first}),{cliCode:'REPORT_RESELECT'});
  const next=await read(selection('1'));
  await h.command({op:'withdraw',id:old.id,baseVersion:old.version});
  await h.capture(1);
  await assert.rejects(read({refresh:next}),{cliCode:'REPORT_RESELECT'});
  const later=await read(selection('1','2'));
  for(const enabled of [false,true]){
    const {generation}=(await json(h.call(registry))).connectors.find(x=>x.id==='kit');
    await json(h.call(registry,{connector:'kit',enabled,generation}));
  }
  await assert.rejects(read({verify:later}),stale);
  await assert.rejects(read({refresh:later}),damaged);
});

test('selecting one project uses a single bounded query even beyond the 50-project directory limit',async t=>{
  const h=await setup(t,51);
  for(let i=1;i<=51;i++)await h.capture(i);
  await assert.rejects(h.client().reviewBriefAll(),{cliCode:'USE_PAGES'});
  const calls=[];
  const read=h.client(0,(url,opts)=>{
    calls.push(url.pathname);
    return agentApi(new Request(url,opts),h.db,h.env);
  }).reviewReport;
  const selected=await read(selection('51'));
  assert.deepEqual(calls,[endpoint]);
  assert.equal(selected.items[0].state,'ready');
  assert.doesNotMatch(selected.text,/AD-1\b/);
  assert.deepEqual(await read({verify:selected}),selected);
});

test('show allocation risk beside the selected result, never turn planned shares into an exposure correction',async t=>{
  const h=await setup(t,2);
  const row=experiment({did:false,arms:4});
  for(const d of row.sidDaily){
    d.assigned=d.sid.endsWith('0')?3000:10;d.assignmentUnit='user';
    if(d.sid.endsWith('1'))d.spend*=2;
  }
  await h.save(row);await h.capture(1);await h.capture(2);
  const draft=await h.client().reviewReport(selection('1','2'));
  const [first]=draft.items;
  assert.equal(first.coverage.allocation,'suspect');
  const block=draft.text.split('AD-2')[0];
  assert.match(block,/疑似分流异常/);assert.match(block,/不能据此放量/);
  assert.match(block,/未做分流折算/);assert.match(block,/相对变化 \+100\.00%/);
  assert.equal(first.figures.comparisons.length,3);
  assert.equal(first.figures.comparisons[0].controlValue,18);
  assert.equal(first.figures.comparisons[0].treatmentValue,36);
  assert.doesNotMatch(JSON.stringify(draft),/"assigned":|assignmentUnit/);
});

test('a response delayed across midnight or past the source expiry cannot be used; JSON key order has no significance',async t=>{
  const h=await setup(t);
  await h.capture(1);
  const c=h.client(),draft=await c.reviewReport(selection('1'));
  const reordered=Object.fromEntries(Object.entries(draft).reverse());
  assert.deepEqual(await c.reviewReport({verify:reordered}),draft);
  for(const edit of [
    p=>p.asOf='2020-02-29',p=>p.items[0].validUntil='2020-02-29T18:00:00Z'
  ]){
    const {signature,...reply}=structuredClone(draft);edit(reply);
    await assert.rejects(h.client(0,()=>Response.json(reply)).reviewReport(selection('1')),stale);
  }
});

test('sorting saved JSON keys never invents changes, including nested pairs, decisions and lead checks',async t=>{
  const h=await setup(t,2);
  await h.capture(1);await h.capture(2);
  const read=h.client().reviewReport;
  const sorted=value=>JSON.parse(JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?
    Object.fromEntries(Object.keys(v).sort().map(key=>[key,v[key]])):v));
  const original=await read(selection('2','1'));
  const copy=sorted(original);
  assert.deepEqual(await read({verify:copy}),original);
  assert.deepEqual((await read({refresh:copy})).updates.items,[]);
  const next=structuredClone(h.rows[1]);
  next.sidDaily.find(d=>d.sid.endsWith('1')&&d.date===day(6)).spend+=8;
  await h.save(next);
  const updated=await read({refresh:copy});
  assert.deepEqual(updated.updates.items,[{demandId:'2',reasons:['主指标读数']}]);
  assert.deepEqual((await read({refresh:sorted(updated)})).updates.items,[]);
  copy.items.reverse();
  await assert.rejects(read({refresh:copy}),damaged);
});

test('check revalidates a menu or a draft once and reports next steps and changes without quoting results',async t=>{
  const h=await setup(t,3);
  await h.capture(1);await h.capture(1,later);
  await h.capture(2,manual);await h.capture(3,later);
  const calls=[],read=h.client(0,(url,opts)=>{
    calls.push(JSON.parse(opts.body));
    return agentApi(new Request(url,opts),h.db,h.env);
  }).reviewReport;
  const menu=await read(selection('2','1','3'));
  calls.length=0;
  const check=await read({check:menu});
  assert.equal(check.state,'choose');assert.equal(calls.length,1);
  assert.equal(calls[0].revision,menu.revision);
  assert.ok(calls[0].items.every(i=>i.traceRevision));assert.equal(calls[0].items[1].note,undefined);
  assert.match(check.text,/3\/5 天/);assert.match(check.text,/--pick/);
  assert.ok(check.text.includes(menu.text));
  const draft=await read({choose:menu,picks:{1:2}});
  const review=await read({check:draft});
  assert.equal(review.state,'draft');assert.equal(review.view,'review-report-check');
  assert.match(review.text,/待人工确认/);assert.match(review.text,/研发确认/);
  assert.match(review.text,/另有 1 条约定/);assert.match(review.text,/3\/5 天/);
  assert.match(review.text,/--verify --text/);
  assert.ok(review.text.indexOf('AD-2')<review.text.indexOf('AD-1'));
  for(const view of [check,review]){
    noPrivate(view);
    assert.doesNotMatch(JSON.stringify(view),/figures|signature|traceRevision|净变化|相对变化|推算日均/);
    await assert.rejects(read({verify:view}),damaged);
  }
  await assert.rejects(read({check:{...menu,text:'旧清单'}}),damaged);
  await h.save({...h.rows[2],title:'修订后的名称'});
  for(const item of [menu,draft])await assert.rejects(read({check:item}),stale);
  const latest=await read({refresh:draft});
  const updated=await read({check:latest});
  assert.match(updated.text,/1 项需重看/);
  assert.match(updated.text,/AD-3.*修订后的名称.*项目名称/);
  assert.doesNotMatch(updated.text,/模拟项目 3/);
  assert.doesNotMatch(JSON.stringify(calls),/旧清单|更新|figures|signature|title|ticket|reasons|模拟项目/);
  assert.match((await read({check:await read({refresh:latest})})).text,/未发现项目内容变化/);
  await h.save({...h.rows[0],visibility:'private'});
  await assert.rejects(read({check:latest}),{status:404});
});

test('an in-flight refresh keeps the explicit choice even if the host edits the previous file in memory',async t=>{
  const h=await setup(t);
  await h.capture(1);await h.capture(1,later);
  const options=await h.client().reviewReport(selection('1'));
  const first=await h.client().reviewReport({choose:options,picks:{1:1}});
  const other=await h.client().reviewReport({choose:options,picks:{1:2}});
  const pinned=first.items[0].selected.note.id;
  let changed=false;
  const app=h.client(0,async(u,o)=>{
    if(!changed&&u.pathname.endsWith('review-report')){
      changed=true;
      first.items[0]=other.items[0];
    }
    return agentApi(new Request(u,o),h.db,h.env);
  });
  const refreshed=await app.reviewReport({refresh:first});
  assert.equal(refreshed.items[0].selected.note.id,pinned);
  assert.deepEqual(refreshed.updates.items,[]);
});

test('the caller can reuse a selection immediately, including before the optional module is loaded',async t=>{
  const h=await setup(t,2);
  await h.capture(1);await h.capture(2);
  const selectionAtClick=selection('1');
  const app=h.client();
  const first=app.reviewReport(selectionAtClick);
  selectionAtClick.items[0].demandId='2';
  const second=app.reviewReport(selectionAtClick);
  const answers=await Promise.all([first,second]);
  assert.deepEqual(answers.map(r=>r.items[0].demandId),['1','2']);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {crc32} from 'node:zlib';
import vm from 'node:vm';
import {day,experiment} from './review-fixture.mjs';

function session(){
  const ctx=vm.createContext({Blob,TextEncoder,URLSearchParams,demoMode:false,workspaceState:{access:{}},
    document:{addEventListener(){}},window:{addEventListener(){}},companyId:'alpha',esc:String,icon:()=>'',reportToday:()=> '2026-12-12'});
  for(const name of ['experiment-core','revenue','did','segment-model','segments','group-report','experiments','report-dates','manual-tracking','report-review','experiment-summary','segment-overview','sheet-export',
    'report-data','board-dates','board-analysis','data-board','report-reference','standup']){
    vm.runInContext(readFileSync(new URL('../dist/'+name+'.js',import.meta.url),'utf8'),ctx,{filename:name});
  }
  return Object.assign(ctx,vm.runInContext('({reportData,sheetExport,reportDates,reportPlacementSelections,reportReview})',ctx));
}
const arm=(id,role,name)=>({id,role,name});
const stats=(spend,clicks=10)=>({spend,impressions:200,clicks,deep:0});
function snapshot(){
  return {enabled:true,canRefresh:true,placement:'推荐',configVersion:'cfg1',aggregation:'source_group_sum',segmentSuccess:100,lastSuccess:99,
    arms:[arm('c','control','对照'),arm('t','treatment','实验 B')],overview:{pairs:[
      {control:'c',treatment:'t',split:true,n:2,first:'2026-12-02',last:'2026-12-04',a:stats(200),b:stats(250,12)}
    ],didPairs:[{control:'c',treatment:'t',split:true,pre:3,post:1,values:{cost:{reference:130,effect:13},ctr:{reference:4,effect:1}}}]}};
}
const scope={stage:{number:1},did:false,phase:d=>d!=='2026-12-03'?'实验期':'',start:'2026-12-02',through:'2026-12-05'};
function unzip(b){
  const files=new Map();let i=0;
  while(b.readUInt32LE(i)===0x04034b50){
    const len=b.readUInt32LE(i+18),n=b.readUInt16LE(i+26),name=b.toString('utf8',i+30,i+30+n);
    const start=i+30+n+b.readUInt16LE(i+28),data=b.subarray(start,start+len);
    assert.equal(b.readUInt16LE(i+8),0);
    assert.equal(crc32(data),b.readUInt32LE(i+14));
    files.set(name,data.toString());i=start+len;
  }
  assert.equal(b.readUInt32LE(i),0x02014b50);
  assert.equal(b.readUInt32LE(b.length-22),0x06054b50);
  assert.equal(b.readUInt32LE(b.length-6),i);
  assert.equal(b.readUInt16LE(b.length-12),files.size);
  return files;
}
test('OOXML workbook preserves dates, numbers and missing values and never interprets a label as a formula',async()=>{
  const {sheetExport}=session();
  const blob=sheetExport.workbook([{name:'明细',columns:[['日期','day'],['分组'],['消耗','number'],['净变化','change'],['缺失','integer']],
    rows:[['2026-12-04','=HYPERLINK("x") <&> _x0041_ '+String.fromCharCode(1),0,-0.15,null],
      ['2026-12-05','@SUM(1)',Number.NaN,Infinity,2]]}]);
  const files=unzip(Buffer.from(await blob.arrayBuffer()));
  assert.equal(files.size,6);
  const sheet=files.get('xl/worksheets/sheet1.xml');
  assert.match(sheet,/inlineStr.*=HYPERLINK\(&quot;x&quot;\) &lt;&amp;&gt; _x005F_x0041_/);
  assert.doesNotMatch(sheet,/<f\b|NaN|Infinity|r="E2"|\x01/);
  assert.match(sheet,/r="A2" s="5"><v>\d+<\/v>/);
  assert.match(sheet,/r="C2" s="2"><v>0<\/v>/);
  assert.match(sheet,/r="D2" s="4"><v>-0.15<\/v>/);
  assert.match(sheet,/autoFilter ref="A1:E3"/);
  assert.throws(()=>sheetExport.workbook([{columns:[['x']],rows:[['x'.repeat(32768)]]}]),/单元格/);
  assert.throws(()=>sheetExport.workbook([{columns:[['x']],rows:new Array(450001)}]),/过多/);
});
test('ordinary totals, daily averages, rates and DID use the exact unrounded overview readings',()=>{
  const {reportData:r}=session(),run=snapshot();
  const rows=r.summary(run,scope).rows,cost=rows.find(row=>row[2]==='消耗'),ctr=rows.find(row=>row[2]==='CTR');
  assert.equal(cost[6][0],200);assert.equal(cost[7][0],250);
  assert.equal(cost[9],0.25);assert.equal(cost[10][0],100);assert.equal(cost[11][0],125);
  assert.equal(ctr[6][0],0.05);assert.equal(ctr[7][0],0.06);
  assert.equal(ctr[8][0],1);assert.equal(ctr[8][1],'points');assert.equal(ctr[10],null);
  assert.equal(rows.find(row=>row[2]==='CPA')[6],null);
  const did=r.summary(run,{...scope,did:true}).rows.find(row=>row[2]==='消耗');
  assert.equal(did[5],3);assert.equal(did[6],1);assert.equal(did[7][0],130);assert.equal(did[8][0],143);assert.equal(did[10],0.1);
  run.overview.didPairs[0].values.cost.reference=-1;
  assert.equal(r.readings(run,true,'cost')[0].lift,null);
  run.overview.pairs[0].a.spend=0;
  assert.equal(r.readings(run,false,'cost')[0].lift,null);
});
test('daily records respect exclusion, status, multiple arms, actual zero and selected placement',()=>{
  const {reportData:r}=session(),run=snapshot();
  run.arms.push(arm('b','treatment','策略 C'));
  const days=[{date:'2026-12-02',status:'ready',groups:{c:stats(50),t:stats(0),b:stats(55)}},
    {date:'2026-12-03',status:'ready',control:stats(9000),treatment:stats(1)},
    {date:'2026-12-04',status:'pending'},{date:'2026-12-05',status:'no_data'}];
  const {rows}=r.daily(run,scope,[{placement:'推荐',days}],[]);
  assert.equal(rows.length,5);
  const shared=rows.filter(r=>r[4]==='对照组');
  assert.equal(shared.length,1);assert.equal(shared[0][7][0],50);
  assert.equal(shared[0][6],'实验 B、策略 C');
  assert.equal(rows.find(r=>r[5]==='实验 B')[7][0],0);
  assert.equal(rows.find(r=>r[5]==='策略 C')[7][0],55);
  assert.equal(rows[3][3],'待产出');assert.equal(rows[4][3],'已产出，无成对数据');
  assert.ok(rows.slice(3).every(v=>v.slice(7).every(n=>n===null)));
  assert.ok(rows.every(v=>v[2]==='推荐'&&v[0]!=='2026-12-03'));
});
test('an explicit export starts from latest, walks older pages and aborts stale or unauthorized reads',async()=>{
  const c=session(),r=c.reportData,run=snapshot();
  const latest={...run,days:[{date:'2026-12-04'}],older:'2026-12-04'},older={...run,days:[{date:'2026-12-03'},{date:'2026-12-02'}]};
  const view={...scope,row:{id:25},scope:{selected:['推荐']},company:'alpha',check(){},
    stack:{querySelectorAll:()=>[{data:older}],querySelector:()=>({result:run})}};
  const calls=[];
  c.externalRequest=async(company,p,post)=>{
    assert.equal(company,'alpha');assert.equal(post,undefined);assert.equal(p.placement,'推荐');
    assert.equal(p.id,25);assert.equal(p.segment,1);calls.push(p.before);return p.before?older:latest;
  };
  const data=await r.externalBlocks(view,run);
  assert.deepEqual(calls,[undefined,'2026-12-04']);
  assert.deepEqual(Array.from(data[0].days,d=>d.date),['2026-12-04','2026-12-02']);
  for(const change of [{segmentSuccess:200},{configVersion:'cfg2'},{lastSuccess:101},{placement:'其他'},{canRefresh:false},{older:'2026-12-05'}]){
    c.externalRequest=async(_,p)=>p.before?{...older,...change}:latest;
    await assert.rejects(r.externalBlocks(view,run),/已更新/);
  }
  older.canRefresh=false;
  await assert.rejects(r.externalBlocks(view,run),/无权/);
  c.workspaceState.access.restricted=true;
  assert.equal(r.actions({id:25},{number:1},{},'ordinary'),'');
});
test('exclusion comparison matches group identities across row reordering and leaves missing results blank',()=>{
  const {reportData:r}=session(),before=snapshot(),after=snapshot();
  after.overview.pairs[0].b.spend=220;
  after.overview.pairs.unshift({...after.overview.pairs[0],treatment:'new'});
  const diff=r.impactRows(before,after,false,'cost');
  assert.equal(diff.length,2);assert.equal(diff[0].change,-15);assert.equal(diff[1].change,null);
  after.overview.didPairs=[];
  assert.equal(r.impactRows(before,after,true,'cost')[0].change,null);
});
test('board values, comparison, shares and coverage have numeric cells. Export contains no backing records',()=>{
  const c=session(),q={dataset:'revenue',dimensions:['date'],metrics:['revenue','ctr'],filters:['scene'],scene:['推荐','搜索'],
    previous:true,share:true,shareBase:'visible',rankMetric:'revenue',grain:'day',limit:'10'};
  const row={fields:{date:'2026-12-04'},values:{revenue:100,ctr:4},previous:{revenue:80,ctr:0},share:25,records:[{secret:'not-authorized'}],expected:2};
  const [result,total,info]=c.boardWorkbook(q,c.rangeOf('2026-12-04','2026-12-04'),[row],row,'收入','模拟');
  assert.equal(result.rows[0][1],100);assert.equal(result.rows[0][2][0],0.04);
  assert.equal(result.rows[0][4][0],0.25);assert.equal(result.rows[0][6],null);
  assert.equal(result.rows[0][7][0],0.25);assert.equal(result.rows[0][8],1);
  assert.equal(total.columns.length,total.rows[0].length);
  assert.match(JSON.stringify(info),/推荐、搜索/);
  assert.doesNotMatch(JSON.stringify([result,total,info]),/not-authorized/);
});
test('both destinations and a follow-up are available without switching the quoted group or date range',()=>{
  const c=session();
  const ref={id:'q',date:'2026-12-12',segment:2,at:'2026-12-12T01:12:00Z',lines:['消耗 100 / 115'],method:'ordinary',
    places:['首页'],meeting:true,week:true,period:{range:'filter',start:'2026-12-01',through:'2026-12-06',excluded:['2026-12-02']}};
  const html=c.referenceToolbar({id:30,reportReferences:[ref]},{number:2});
  assert.match(html,/data-reference-meeting="q"/);assert.match(html,/data-reference-week="q"/);assert.match(html,/data-edit-reference="q"/);
  assert.notEqual(c.referenceSampleKey(ref),c.referenceSampleKey({...ref,period:{...ref.period,excluded:['2026-12-03']}}));
  const summary=c.standupOutput({referenceItems:[{...ref,source:'workspace'}],experiment:'未过滤的结果',groups:[1]});
  assert.equal(summary.experiment,null);assert.equal(summary.groups.length,0);
});

function visit(c={}){
  const x=session();x.workspaceState.access={preferenceOwner:'user1'};x.window.location={hash:'#experiments'};
  x.history={state:null,replaceState(state,_,url){this.state=state;x.window.location.hash=url;}};
  const row={id:44,state:'实验中',title:'勿缓存',sidStart:'2026-12-01',expStart:'2026-12-02',placements:['feed','search'],
    sid:'secret-sid',experimentArms:[{role:'control',sid:'first'},{role:'treatment',sid:'second'}],...c};
  const group=x.activeSegment(row),scope=x.reportPlacementScope('alpha',row.id,group);
  const period={start:'2026-12-02',through:'2026-12-07',range:'filter',excluded:['2026-12-03']};
  return {x,row,group,scope,period};
}
test('a browser visit restores only valid dates and placements without retaining titles, people or SID data',()=>{
  const {x,row,scope,period}=visit(),dates=x.reportDates;
  x.reportPlacementSelections.set(scope.key,['search']);
  dates.set(scope,'ordinary',period);
  dates.remember(row,'workspace');
  assert.equal(x.window.location.hash,'#experiments/44/1');
  const stored=JSON.stringify(x.history.state);
  assert.doesNotMatch(stored,/secret-sid|user1|search|second|勿缓存/);
  const other=visit();
  other.x.history.state=JSON.parse(stored);
  const restore=()=>other.x.reportDates.restore(other.scope,other.group);
  assert.equal(restore().source,'workspace');
  assert.equal(other.x.reportDates.get(other.scope,'ordinary').excluded[0],'2026-12-03');
  assert.equal(other.x.reportPlacementSelections.get(scope.key)[0],'search');
  other.x.workspaceState.access.preferenceOwner='user2';
  assert.equal(restore(),null);
  other.x.workspaceState.access.preferenceOwner='user1';
  const p=other.x.history.state.reportFilter;
  p.selected=[2];assert.equal(restore(),null);
  p.selected=[1];p.ordinary.excluded=['2026-02-30'];assert.equal(restore(),null);
  assert.equal(dates.restore({...scope,key:'beta'},other.group),null);
  assert.equal(dates.restore(scope,{...other.group,expStart:'2026-12-03'}),null);
  x.window.location.hash='#experiments/44/1?ref=original';
  dates.clear(scope,'ordinary');dates.remember(row,'external');
  assert.equal(JSON.stringify(x.history.state),stored);
  x.window.location.hash='#experiments';dates.remember({...row,visibility:'private'},'workspace');
  assert.equal(JSON.stringify(x.history.state),stored);
});
test('a live configuration edit drops invalid prior filters while new observations and renaming are safe',()=>{
  const {x,group,scope,period}=visit(),d=x.reportDates;
  d.reconcile(scope,group);d.set(scope,'ordinary',period);
  d.reconcile(scope,{...group,metricGroups:[{days:[]}],experimentArms:group.experimentArms.map(a=>({...a,name:'renamed'}))});
  assert.equal(d.get(scope,'ordinary'),period);
  d.reconcile(scope,{...group,experimentArms:[{role:'treatment',sid:'third'}]});
  assert.equal(d.get(scope,'ordinary'),undefined);assert.match(scope.restoreNotice,/日期筛选/);
});

test('sub-centesimal shifts are directional without displaying a negative zero',()=>{
  const {reportData:r}=session();
  for(const n of [-0.002,0.002,0,-0,-1e-14])assert.doesNotMatch(r.describeChange(n,' pp'),/[-+]0\\.00 pp/);
  assert.match(r.describeChange(-0.002,' pp'),/下降不足 0.01 个百分点/);
  assert.match(r.describeChange(4.325,' pp'),/[+]4.33 pp/);
});

test('an exploratory date range restores only predefined reasons, and saved quotes & Excel carry the same filter',()=>{
  const {x,row,scope,period}=visit();
  const filtered={...period,reason:'数据延迟',adjustedAt:'2026-12-10T00:30:00.000Z'};
  x.reportDates.set(scope,'ordinary',filtered);
  x.reportDates.remember(row,'workspace');
  const other=visit();
  other.x.history.state=JSON.parse(JSON.stringify(x.history.state));
  other.x.reportDates.restore(other.scope,other.group);
  assert.deepEqual({...other.x.reportDates.get(other.scope,'ordinary'),excluded:[...other.x.reportDates.get(other.scope,'ordinary').excluded]},filtered);
  assert.match(x.referencePeriodText(filtered),/排除 2026-12-03.*探索性筛选.*数据延迟/);
  assert.match(x.referencePeriodText(period),/手动排除，未补充原因/);
  const meta=x.reportData.provenance(snapshot(),{row,stage:{number:1},scope,period:filtered},[]);
  assert.match(JSON.stringify(meta.rows),/2026-12-03.*cfg1.*探索性筛选.*数据延迟.*调整时间/);
  const saved=other.x.history.state.reportFilter.ordinary;
  saved.reason='unrecognized';saved.adjustedAt='not-a-date';
  other.x.reportDates.restore(other.scope,other.group);
  assert.equal(other.x.reportDates.get(other.scope,'ordinary').reason,undefined);
  assert.equal(other.x.reportDates.get(other.scope,'ordinary').adjustedAt,undefined);
});
test('a shortened window can compare against the whole segment and its untrimmed dates without mixing versions',async()=>{
  const {x,row,group,scope,period}=visit(),run=snapshot(),requests=[];
  x.externalRequest=async(_,query)=>{requests.push(query);return run;};
  const c={check(){},target:group,stage:group,scope,row,method:'ordinary',period,subset:['feed'],
    stack:{querySelector:()=>({result:run})}};
  await x.reportData.baseline(c,run,false);
  await x.reportData.baseline(c,run,true);
  assert.equal(requests[0].since,period.start);assert.equal(requests[0].exclude,undefined);
  assert.equal(requests[1].since,undefined);assert.equal(requests[1].through,undefined);
  assert.equal(requests[1].places,'["feed"]');
  await assert.rejects(x.reportData.baseline(c,{...run,configVersion:'newer'},true),/已更新/);
});

test('unequal allocation: keep raw totals, attach only eligible volume estimates, and never rescale rates or source means',()=>{
  const c=session(),run=snapshot(),p=run.overview.pairs[0];
  run.plan={c:40,t:20};run.overview.places=1;
  const flow=c.reportReview.assess(run,p);
  assert.equal(flow.review.state,'unknown');assert.match(flow.review.why,/实际入组/);
  assert.equal(flow.scale,2);assert.equal(flow.actual,false);
  const rows=c.reportData.summary(run,scope).rows;
  assert.equal(rows[0][9],0.25);
  assert.equal(rows[0][12],1.5);
  assert.match(rows[0][13],/计划估算.*暂不能判断/);
  for(const key of ['CTR','CVR','CPA'])assert.equal(rows.find(r=>r[2]===key)[12],null);
  const lines=c.overviewQuoteLines(run,'cost','',true);
  assert.match(lines[0],/原值变化 .25%.*计划估算.*150%/);
  assert.doesNotMatch(c.overviewQuoteLines(run,'cost')[0],/计划估算/);
  assert.match(c.overviewQuoteLines(run,'ctr','',true)[0],/比率不折算/);
  assert.doesNotMatch(c.overviewQuoteLines(run,'ctr','',true)[0],/×2/);
  assert.equal(c.reportReview.assess({...run,aggregation:'source_group_mean'},p).scale,null);
  assert.equal(c.reportReview.assess({...run,planSwitch:'2026-12-03'},p).scale,null);
  assert.equal(c.reportReview.assess(run,{...p,split:false}).scale,null);
  assert.equal(c.reportReview.assess({...run,overview:{places:2}},p).scale,null);
  assert.equal(c.reportReview.assess({...run,plan:{c:70,t:40}},p).scale,null);
  assert.equal(c.reportReview.assess({...run,plan:{c:50,t:0}},p).scale,null);
});
test('sample checks use explicit first-assignment counts and flag opposing daily shifts even when totals cancel',()=>{
  const c=session(),plan={controlShare:50,share:50};
  const check=(counts,group=plan)=>c.groupTraffic(group,counts.map((traffic,i)=>({date:'2026-12-0'+(i+1),traffic,assignmentUnit:'user'})));
  const good=check([[4000,2000]],{controlShare:40,share:20});
  assert.equal(good.scale,2);assert.equal(good.review.state,'clear');
  assert.match(c.reportReview.detail(good),/对照占比预期 66.67%、实际 66.67%/);
  const suspect=check([[8000,2000]]);
  assert.match(c.reportReview.detail(suspect),/预期 50%、实际 80%.*暂停折算/);
  const mixed=c.reportReview.panel({eligible:4},[{pairKey:'a',label:'B',totalDays:4,flow:good},{pairKey:'b',label:'C',totalDays:3,flow:suspect}]);
  assert.match(mixed,/配对 4\/4 天 · 另有 1 组需复核/);
  assert.match(mixed,/疑似分流异常 · 请先核对入组 · 配对 3\/4 天/);
  for(const counts of [[[7000,3000]],[[8000,2000],[2000,8000]],[[0,250]]]){
    const flagged=check(counts);
    assert.equal(flagged.review.state,'suspect');assert.equal(flagged.scale,null);
    assert.match(flagged.basis,/疑似分流异常/);
  }
  assert.equal(check([[80,20]]).review.state,'suspect');
  assert.equal(check([[8,2]]).review.state,'unknown');
  assert.equal(check([[99,1]],{controlShare:99,share:1}).review.state,'unknown');
  assert.equal(c.groupTraffic(plan,[{traffic:[7000,3000]}]).review.state,'unknown');
  assert.equal(c.groupTraffic(plan,[{traffic:[7,3],assignmentUnit:'user'},{traffic:[7,3],assignmentUnit:'device'}]).scale,null);
  assert.equal(check([[1000,500]],{...plan,planConflict:true}).scale,null);
  assert.equal(check([[1000,500]],{...plan,planSwitch:'2026-12-02'}).scale,null);
});
test('a filtered workspace keeps the full-segment warning and uses only paired dates for outcomes',()=>{
  const x=session(),days=['2026-12-02','2026-12-03','2026-12-04'];
  const stage={number:2,placements:['推荐'],start:'2026-12-01',expStart:days[0],expEnd:days[2],
    experimentArms:[{role:'control',sid:'A',share:40,name:'对照'},{role:'treatment',sid:'B,C',share:20,name:'测试'}],
    sidDaily:days.flatMap(date=>['A','B','C'].map(sid=>({sid,date,placement:'推荐',impressions:sid==='A'?1:9000,
      assigned:sid==='A'?4000:date===days[1]?2200:1000,assignmentUnit:'device',spend:sid==='A'?100:30,clicks:1,deep:0,updatedAt:'2026-12-06T00:00:00Z'})))};
  const before=x.workspaceSegmentOverview(stage),p=before.overview.pairs[0];
  assert.equal(p.n,3);assert.equal(p.flow.review.state,'suspect');assert.equal(p.flow.scale,null);
  assert.equal(x.overviewValue(p.a,'cost'),300);assert.equal(x.overviewValue(p.b,'cost'),180);
  const filter={range:'filter',start:days[0],through:days[2],excluded:[days[1]]};
  const run=x.workspaceSegmentOverview(x.reportDates.project(stage,filter,'ordinary'));
  const pair=run.overview.pairs[0];
  assert.equal(pair.n,2);assert.equal(pair.flow.review.state,'suspect');assert.equal(pair.flow.scale,null);
  assert.match(pair.flow.review.why,/全部日期/);
  const independent=x.workspaceSegmentOverview({...stage,sidDaily:stage.sidDaily.filter(d=>d.date!==days[1])});
  const normal=independent.overview.pairs[0].flow;
  assert.equal(normal.review.state,'clear');assert.equal(normal.scale,2);
  assert.equal(run.eligible,2);
  assert.deepEqual(Array.from(pair.flow.traffic),[8000,4000]);
  // The report copies an ended or archived stage to apply its historical cut-off.
  for(const end of [{state:'已结束'},{archived:true}]){
    const target=x.overviewStage(end,stage),filtered=x.reportDates.project(target,filter,'ordinary');
    const copy=x.overviewStage(end,filtered);
    const result=x.workspaceSegmentOverview(copy),selected=result.overview.pairs[0];
    assert.equal(selected.flow.review.state,'suspect');
    assert.equal(selected.flow.scale,null);
    assert.match(x.overviewQuoteLines(result,'cost','',true)[0],/暂停折算/);
    assert.equal(x.reportData.summary(result,scope).rows[0][12],null);
    const [group]=x.scopedMetricGroups(copy);
    const reading=x.periodReading(copy,group,'cost');
    assert.equal(reading.change,null);assert.match(reading.basis,/暂停折算/);
    assert.match(x.workspaceComparisonTables(copy,[group]),/暂停折算/);
    assert.ok(!JSON.stringify(copy).includes('"assigned":2200'));
  }
  assert.equal(x.reportReview.change(normal,'cost',200,120),20);
  assert.equal(x.reportReview.change(normal,'ctr',100,80),null);
  assert.equal(stage.sidDaily.length,9);
});

test('a spike is a review cue only, not an exclusion. Keep real zeros and separate phases, placements and switch intervals',()=>{
  const {reportReview}=session();
  const date=i=>'2026-12-'+String(i).padStart(2,'0');
  const c={stack:{},stage:{},start:date(1),through:date(11),phase:d=>d===date(11)?'':'实验期'};
  const daily=Array.from({length:7},(_,i)=>({date:date(i+1),place:'推荐',id:'c',role:'对照组',phase:'实验期',
    status:'已产出',values:stats(i===4?0:i===6?500:100)}));
  daily.push({date:date(8),place:'推荐',status:'待产出'},{date:date(9),place:'推荐',status:'已产出，无成对数据'});
  const original=structuredClone(daily);
  const scan=(items,stage={})=>reportReview.dailySignals({...c,stage},items,'cost');
  const report=scan(daily);
  assert.equal(report.examined,1);assert.deepEqual([...report.outliers],[date(5),date(7)]);
  assert.match([...report.issues.get(date(5))][0],/0 元.*100 元/);
  assert.match([...report.issues.get(date(8))][0],/待产出/);
  assert.match([...report.issues.get(date(9))][0],/无成对/);
  assert.match([...report.issues.get(date(10))][0],/缺少配对/);
  assert.equal(report.issues.has(date(11)),false);
  for(const key of ['place','phase','id']){
    assert.equal(scan(daily.map((d,i)=>i===0?{...d,[key]:'另一段'}:d)).examined,0);
  }
  assert.equal(scan(daily,{expStartMode:'inherit',sidStart:date(3)}).examined,0);
  const duplicate=scan([...daily,daily[6]]);
  assert.equal(duplicate.examined,0);
  assert.match([...duplicate.issues.get(date(7))][0],/多条记录/);
  const measured=daily.slice(0,7).map(d=>({...d,metric:'cost',status:'日观测 · 消耗',values:d.values.spend}));
  assert.deepEqual([...scan(measured).outliers],[date(5),date(7)]);
  assert.deepEqual(daily,original);
});
test('one chosen pair applies to both summary and detail, flags incomplete placements and cannot fall through to another arm',()=>{
  const {reportData}=session(),run=snapshot();
  run.overview.places=2;
  run.arms.push(arm('t2','treatment','实验 C'));
  run.overview.pairs.push({...run.overview.pairs[0],treatment:'t2'});
  const c={...scope,pair:JSON.stringify([true,'c','t2'])};
  const selected=reportData.selectedRun(run,c);
  assert.deepEqual(selected.overview.pairs.map(p=>p.treatment),['t2']);
  const point={date:scope.start,control:'c',place:'推荐',treatment:'t2',a:stats(10),b:stats(0)};
  const observations=[];
  const raw=reportData.daily(selected,c,[],[point,{...point,treatment:'t',b:stats(30)}],observations);
  assert.equal(raw.rows.length,2);assert.doesNotMatch(JSON.stringify(raw),/实验 B/);
  assert.equal(observations.length,2);assert.ok(observations.every(s=>s.status.includes('版位未齐')));
  const full=reportData.daily(selected,c,[],[point,{...point,place:'视频'}]);
  assert.ok(full.rows.every(r=>r[3]==='已产出'));
  const duplicate=reportData.daily(selected,c,[],[point,point]);
  assert.ok(duplicate.rows.every(r=>r[3].includes('多条记录')));
  assert.equal(reportData.selectedRun(run,{...c,did:true}).overview.didPairs.length,0);
  assert.throws(()=>reportData.selectedRun(run,{...c,pair:JSON.stringify([true,'c','gone'])}),/已更新/);
});
test('combined reports retain per-placement assignment warnings without pooling people or changing other arms',()=>{
  const c=session(),stage=experiment({arms:3,places:['入口一','入口二']});
  for(const d of stage.sidDaily){
    d.assignmentUnit='user';
    d.assigned=d.sid.endsWith('0')?4000:d.sid.endsWith('2')&&d.placement==='入口一'&&d.date===day(6)?15000:3000;
  }
  const original=structuredClone(stage);
  const run=c.workspaceSegmentOverview(stage);
  for(const did of [false,true]){
    const method=did?'did':'ordinary',list=did?'didPairs':'pairs';
    const filter={range:'filter',start:day(did?1:5),through:day(7),excluded:[day(6)]};
    const filtered=c.workspaceSegmentOverview(c.reportDates.project(stage,filter,method));
    for(const view of [run,filtered]){
      const [clean,flag]=view.overview[list];
      const flow=c.reportReview.assess(view,flag);
      assert.equal(flow.review.state,'suspect');assert.equal(flow.scale,null);
      assert.ok(!flow.actual&&!flow.traffic&&!flow.review.total);
      assert.match(c.reportReview.detail(flow),/疑似分流异常.*入口一/);
      assert.doesNotMatch(c.reportReview.detail(flow),/入口二|按入组量|计划估算/);
      assert.equal(c.reportReview.assess(view,clean).review.state,'unknown');
      const html=c.overviewPanel(view,1,method);
      assert.match(html,/<summary[^>]*>[^<]*疑似分流异常[^<]*入口一/);
      assert.doesNotMatch(html,/配对 undefined|按入组量 ×/);
      const rows=c.reportData.summary(view,{...scope,did}).rows;
      assert.match(JSON.stringify(rows[1]),/疑似分流异常.*入口一/);
      assert.doesNotMatch(JSON.stringify(rows[0]),/疑似分流异常/);
      if(!did){
        assert.equal(rows[1][12],null);
        assert.match(c.overviewQuoteLines(view,'cost','',true)[1],/疑似分流异常.*入口一/);
      }
    }
    assert.equal(filtered.overview[list][1][did?'post':'n'],2);
    const selected=c.workspacePlacementStage(stage,{options:stage.placements,selected:['入口二']});
    const single=c.workspaceSegmentOverview(c.reportDates.project(selected,filter,method));
    assert.doesNotMatch(c.overviewPanel(single,1,method),/疑似分流异常/);
    if(!did)assert.equal(single.overview.pairs[1].flow.scale,4/3);
    // Placement two is only assessable after filtering. Keep both warnings.
    const mixed=structuredClone(stage);
    for(const d of mixed.sidDaily.filter(d=>d.placement==='入口二'&&d.sid.endsWith('2'))){
      if(d.date===day(5))d.assigned=15000;
      if(d.date===day(6))delete d.assignmentUnit;
    }
    const union=c.workspaceSegmentOverview(c.reportDates.project(mixed,filter,method));
    assert.deepEqual([...union.overview[list][1].flow.review.places],stage.placements);
  }
  const frozen=c.reportDates.project(stage,{range:'overview',start:day(1),through:day(5)},'did');
  assert.doesNotMatch(c.overviewPanel(c.workspaceSegmentOverview(frozen),1,'did'),/疑似分流异常/);
  assert.deepEqual(stage,original);
});
test('multi-placement DID references freeze the paired overview, dates and method. Changes to version or baseline cannot pass as current',async()=>{
  const x=session(),run=snapshot();
  const w={experimentId:'',metric:'消耗',unit:'元',start:'2026-12-01',intervention:'2026-12-05',end:'2026-12-10'};
  const stage={number:1,didWindows:[w]}, row={id:31};
  const ref={period:{start:w.start,through:w.end,range:'filter',excluded:['2026-12-07']},places:['推荐','视频'],
    method:'did',segment:1,windowSpec:w,analysisMetric:'cost',overviewVersion:'cfg1',observation:JSON.stringify([true,'c','t'])};
  const requests=[];x.externalRequest=async(company,p)=>{assert.equal(company,'alpha');requests.push(p);return run;};
  run.overview.places=2;
  run.overview.didPairs.push({...run.overview.didPairs[0],treatment:'other'});
  const quote=await x.externalOverviewRecheck('alpha',row,stage,ref);
  assert.equal(requests.length,1);assert.equal(requests[0].reportMethod,'did');assert.equal(requests[0].exclude,'2026-12-07');
  assert.equal(requests[0].places,JSON.stringify(ref.places));
  assert.equal(quote.length,2);assert.match(quote[0],/按日合计/);
  assert.match(quote[1],/实验 B.*前 3 天.*后 1 天.*130 元.*143 元.*10%/);
  assert.match(x.overviewPanel(run,1,'did'),/data-report-focus/);
  await assert.rejects(x.externalOverviewRecheck('alpha',row,stage,{...ref,overviewVersion:'other'}),/配置已变更/);
  await assert.rejects(x.externalOverviewRecheck('alpha',row,stage,{...ref,windowSpec:{...w,intervention:'2026-12-06'}}),/窗口已变更/);
  assert.equal(requests.length,2);
});

test('ordinary cumulative CPA retains the full paired window in the overview, citation and Excel even on a zero-conversion day',()=>{
  const c=session(),days=['2026-12-02','2026-12-03','2026-12-04'];
  const stage={number:1,start:'2026-12-01',expStart:days[0],expEnd:days[2],placements:['推荐'],analysisMetric:'cpa',
    experimentArms:[{role:'control',sid:'A',name:'对照'},{role:'treatment',sid:'B',name:'实验'}],
    sidDaily:days.flatMap(date=>['A','B'].map(sid=>({date,sid,placement:'推荐',impressions:100,clicks:10,spend:sid==='A'?10:30,
      deep:sid==='B'&&date===days[0]?0:2,updatedAt:'2026-12-06T00:00:00Z'})))};
  const period={range:'filter',start:days[0],through:days[2],excluded:[days[1]]};
  const run=c.workspaceSegmentOverview(c.reportDates.project(stage,period,'ordinary'));
  assert.equal(run.overview.pairs[0].metricDays.cpa.n,1); // Only one day supports a daily CPA review.
  assert.match(c.overviewPanel(run,1,'ordinary'),/2026-12-02 至 2026-12-04 · 2 个完整日/);
  assert.match(c.overviewQuoteLines(run,'cpa')[0],/2026-12-02 至 2026-12-04（2 个完整日）.*CPA 5 元 \/ 30 元/);
  const row=c.reportData.summary(run,scope).rows.find(r=>r[2]==='CPA');
  assert.deepEqual([...row.slice(3,6),row[6][0],row[7][0]],[days[0],days[2],2,5,30]);
});

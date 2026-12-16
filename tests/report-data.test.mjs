import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {crc32} from 'node:zlib';
import vm from 'node:vm';

function session(){
  const ctx=vm.createContext({Blob,TextEncoder,URLSearchParams,demoMode:false,workspaceState:{access:{}},
    document:{addEventListener(){}},window:{addEventListener(){}},companyId:'alpha',esc:String,icon:()=>'',reportToday:()=> '2026-12-12'});
  for(const name of ['revenue','did','segments','group-report','experiments','report-dates','segment-overview','sheet-export',
    'report-data','board-dates','board-analysis','data-board','report-reference','standup']){
    vm.runInContext(readFileSync(new URL('../dist/'+name+'.js',import.meta.url),'utf8'),ctx,{filename:name});
  }
  return Object.assign(ctx,vm.runInContext('({reportData,sheetExport,reportDates,reportPlacementSelections})',ctx));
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

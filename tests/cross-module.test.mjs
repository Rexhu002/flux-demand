import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareWebAssets} from '../scripts/web-assets.mjs';

function app(files,options={}){
  const ctx=vm.createContext({companyId:'demo',companyProfile:{primary_metric:'cost',metricLabel:'消耗'},
    document:{addEventListener(){},hidden:false},window:{addEventListener(){}},demoMode:false,esc:String,
    workspaceState:{access:{preferenceOwner:'owner'},revision:1},reportToday:()=> '2026-12-12',...options});
  for(const name of files.split(' '))vm.runInContext(readFileSync(new URL('../dist/'+name+'.js',import.meta.url),'utf8'),ctx,{filename:name});
  return ctx;
}
test('an ordinary quote keeps common days and raw change, and a link pins the saved window despite new data',()=>{
  const c=app('revenue did experiment-core segments group-report experiments analysis-templates experiment-summary segment-overview standup report-reference');
  const group=(sid,traffic,amounts)=>({sid,name:sid,controlSid:'A',placement:'feed',days:amounts.map((v,i)=>({
    date:'2026-12-'+(8+i+'').padStart(2,'0'),traffic:[100,traffic],values:[100,100,10,10,100,v,1,1],updatedAt:'2026-12-12T01:00:00Z'}))});
  const stage={number:2,start:'2026-12-07',placements:['feed'],experimentArms:['A','B','C'].map((sid,i)=>({
    sid,name:sid,role:i?'treatment':'control'})),metricGroups:[group('B',110,[106,106,106,0]),group('C',50,[54,54,54])]};
  const row={...stage,id:42},scope=c.reportPlacementScope('demo',42,stage),template=vm.runInContext('analysisTemplates',c);
  const quote=c.referenceSummary(row,stage,{querySelector:()=>null});
  assert.equal(quote.basis,'overview');assert.equal(quote.period.through,'2026-12-10');
  assert.match(quote.lines[0],/3 个完整日.*\+6%/);assert.match(quote.lines[1],/-46%/);
  assert.match(c.referenceSummary(row,stage,{querySelector:()=>null},null,true).lines[1],/\+8%/);
  const extra=group('C',50,[54,54,54,900]);stage.metricGroups[1]=extra;
  template.bypass(scope,quote);
  const view=template.stageView(stage,scope,'ordinary');
  assert.equal(view.expEnd,'2026-12-10');
  assert.deepEqual(c.workspaceRecheck(row,stage,quote),quote.lines);
  template.apply(scope,null);assert.equal(template.resolve(scope,stage,'ordinary'),null);
  assert.equal(c.standupOutput({referenceItems:[quote],groups:['other']}).groups.length,0);
});
test('a failed evidence batch does not cancel siblings and retries only affected rows',async()=>{
  const calls=[],rows=Array.from({length:21},(_,i)=>({id:i+1,state:'实验中',experimentArms:[{},{}]}));
  let seq=1;
  const c=app('assistant-evidence',{rows,view:{nav:'首页'},assistantView:{},canUseWorkAssistant:()=>true,assistantRefresh(){},
    externalRequest:async(company,{ids})=>{
      calls.push(ids);
      if(seq!==2&&ids.startsWith('11,'))throw Error('timeout');
      return {enabled:true,runs:ids.split(',').map(demand=>({demand,seq}))};
    }});
  const s=vm.runInContext('monitorState',c);
  await c.loadMonitorEvidence(true);
  assert.equal(s.data.size,11);assert.equal(s.errors.length,10);assert.equal(s.data.get('21').seq,1);
  assert.equal(c.monitorUnavailable(rows[0]),false);assert.ok(c.monitorUnavailable(rows[10]));
  seq++;await c.loadMonitorEvidence(true,true);
  assert.equal(calls.length,4);assert.equal(calls[3],calls[1]);assert.equal(s.data.size,21);assert.equal(s.failed,false);
  seq++;await c.loadMonitorEvidence(true);assert.equal(s.data.get('11').seq,2);assert.equal(s.data.get('1').seq,3);
  c.document.hidden=true;await c.loadMonitorEvidence(true,true);assert.equal(calls.length,7);
});
test('coverage cannot infer completeness when the same scheduled slice is missing on both days',()=>{
  const c=app('revenue'),range=date=>c.businessRange([{date,scene:'A',impressions:10,revenue:2}],date,1);
  const check=()=>c.assessRevenueCoverage(range('2026-12-11'),range('2026-12-04'),'');
  assert.equal(check().basis,'按已到明细');
  c.companyProfile.revenue_schedule=JSON.stringify('A\nB | 视频 | 甲 | 2026-12-01 |');
  assert.ok(!check().complete);assert.equal(check().current.missing.length,1);assert.equal(check().prior.missing.length,1);
  c.companyProfile.revenue_schedule=JSON.stringify('A\nB | 视频 | 甲 | 2026-10-01 | 2026-11-30');
  assert.ok(check().complete);assert.throws(()=>c.revenueSchedule('A|||2026-11-31|'));
});
test('only relevant Hive changes affect the saved basis',()=>{
  const c=app('data-board board-dates hive-fields hive-board board-analysis board-explorer');
  const id='hive-11111111-2222-3333-4444-555555555555';
  const def={id,name:'mock',table:'demo.a',date:'dt',format:'iso',dimensions:[],metrics:[{field:'spend',agg:'sum'}],units:{spend:'元'}};
  c.hiveRegister(def);
  const query={dataset:id,metrics:[id+'_m0']},saved={query,hiveBasis:c.boardBasis(query)};
  c.hiveRegister({...def,labels:{spend:'新名称'},revision:4});assert.equal(c.boardBasisChanges(saved).length,0);
  c.hiveRegister({...def,metrics:[{field:'spend',agg:'avg'}]});assert.match(c.boardBasisChanges(saved)[0],/求和.*平均值/);
});
test('home changes include a newly reporting comparison and avoid comparing unrelated sources',()=>{
  const c=app('home'),stamp={state:'实验中',segment:1,arms:'same',plan:'same'};
  const prev={...stamp,values:{B:'+1%'}},added={key:'C',group:'策略 C',label:'消耗',value:'-6%'};
  assert.match(c.glanceDiff(prev,stamp,[{key:'B',value:'+1%'},added])[0],/策略 C.*首次出数.*-6%/);
  assert.equal(c.glanceDiff(prev,stamp,[added]).length,0);
});
test('deployed HTML fingerprints styles and scripts and defers a syntactically complete board bundle',()=>{
  const assets={},versions=prepareWebAssets(assets),html=assets['/index.html'];
  for(const [,name,hash] of html.matchAll(/(?:src|href|data-board-module)="([\w.-]+\.(?:js|css))\?v=([a-f0-9]+)"/g))assert.equal(versions['/'+name],hash);
  assert.match(html,/data-board-module="board-module.js\?v=/);assert.doesNotMatch(html,/src="board-explorer.js/);
  new vm.Script(assets['/board-module.js']);
});

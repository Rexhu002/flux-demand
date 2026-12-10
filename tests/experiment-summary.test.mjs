import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const read=name=>readFileSync(new URL('../dist/'+name+'.js',import.meta.url),'utf8');
const noop=()=>{};
const esc=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
const day={date:'2026-12-08',control:{spend:100},treatment:{spend:112}};
const run={demand:'1',segment:2,aggregation:'source_group_sum',arms:[{id:'a',name:'基线',role:'control'},{id:'b',name:'策略 B',role:'treatment'}],
  placements:[{placement:'推荐',status:'ready',latest:day},{placement:'搜索',status:'no_data',latest:null}]};

test('external-only experiments surface in the catalog, demand table, board and read-only member views',()=>{
  const row={id:1,title:'推荐实验',state:'实验中',sid:'b',segmentHistory:[{}],experimentArms:run.arms};
  const snapshot={arms:run.arms,aggregation:run.aggregation,placement:'推荐',days:[{...day,status:'ready'}]};
  const c=vm.createContext({esc,document:{addEventListener:noop},window:{addEventListener:noop},demoMode:true,companyId:'north',
    demoExternalSnapshot:()=>snapshot,activeSegment:r=>r,runNumber:r=>r.segmentHistory.length+1,
    states:['实验中'],stateColors:[],pill:()=>'',companyProfile:{primary_metric:'cost'},sidSpendReadings:()=>null,completeDaily:()=>[],completeSpendDays:()=>[],
    dailyPeriodReading:()=>null,experimentKeys:['sid'],groupNumber:(n,unit)=>n+unit,relativeLift:(a,b)=>100*(b-a)/a});
  for(const name of ['group-report','experiment-summary','experiments','pool','member'])vm.runInContext(read(name),c);
  // Use the actual entry templates with an empty workspace measurement series.
  vm.runInContext('completeDaily=completeSpendDays=()=>[];sidSpendReadings=dailyPeriodReading=()=>null;',c);
  for(const html of [c.experimentEntry(row,true),c.poolExperimentCell(row),c.poolBoardExperiment(row),c.memberProjectList([{...row,segment:2}],'north')]){
    assert.match(html,/最近完整日消耗/);assert.match(html,/100 元/);assert.match(html,/112 元/);assert.match(html,/2026-12-08/);
  }
  const three={...row,experimentArms:[{id:'a',role:'control'},...['b','c','d'].map(id=>({id,role:'treatment'}))]};
  c.demoExternalSnapshot=()=>({...snapshot,arms:three.experimentArms,days:[{date:day.date,status:'ready',groups:{a:{spend:10},b:{spend:12},c:{spend:8},d:{spend:10}}}]});
  assert.match(c.experimentEntry(three,true),/正向 · 1\/3 组（33.3%）/);
  assert.match(c.poolBoardExperiment(three),/正向 · 1\/3 组（33.3%）/);
  assert.doesNotMatch(c.externalAvailabilityLabel({...row,visibility:'private'}),/112/);
  const byArm={...run,placements:[{placement:'A',status:'pending',latest:{date:day.date,groups:{a:{spend:0},b:{spend:10}}}},...run.placements.slice(1)]};
  const expanded=c.externalDayOverview(byArm,true);
  for(const s of ['基线 0 元','策略 B 10 元','后续待产出','搜索 · 已产出，无成对数据'])assert.ok(expanded.includes(s));
  assert.doesNotMatch(expanded,/Infinity|NaN/);
});

test('visible rows share one request, refresh in place and discard earlier results',async()=>{
  const registry=new Map(),events={},pending=[];
  const ctx=vm.createContext({esc,document:{hidden:false,querySelector:()=>null,addEventListener:(n,f)=>events[n]=f},
    customElements:{define:(n,cls)=>registry.set(n,cls)},HTMLElement:class{hasAttribute(){return false;}},
    externalRequest:(company,params)=>{const p=Promise.withResolvers();pending.push({company,params,...p});return p.promise;},
    setTimeout,clearTimeout,setInterval:()=>1,clearInterval:noop,groupNumber:(n,u)=>n+u,relativeLift:(a,b)=>100*(b-a)/a});
  vm.runInContext(read('experiment-summary'),ctx);
  const Node=registry.get('experiment-availability');
  const make=demand=>Object.assign(new Node(),{dataset:{company:'a',segment:'2',demand},hidden:true,isConnected:true});
  const sidebar=make('1'),cell=make('1'),other=make('2');
  for(const n of [sidebar,cell,other])n.connectedCallback();await new Promise(resolve=>setTimeout(resolve,80));
  assert.equal(pending.length,1);assert.equal(pending[0].params.ids,'1,2');
  events['experiment-summary-refresh']({detail:{company:'a',id:'1'}});await new Promise(resolve=>setTimeout(resolve,80));
  pending[1].resolve({runs:[run]});await new Promise(setImmediate);
  assert.equal(sidebar.dataset.externalReady,day.date);assert.equal(sidebar.innerHTML,cell.innerHTML);
  pending[0].resolve({runs:[]});await new Promise(setImmediate);
  assert.equal(sidebar.hidden,false);assert.equal(other.hidden,true);
  events['experiment-summary-refresh']({detail:{company:'a'}});await new Promise(resolve=>setTimeout(resolve,80));
  pending[2].resolve({runs:[]});await new Promise(setImmediate);
  assert.equal(sidebar.hidden,true);assert.equal(sidebar.dataset.externalReady,undefined);
});

test('direction uses the configured metric and unique comparable treatment arms',()=>{
  const c=vm.createContext({esc,companyProfile:{primary_metric:'cost'}});
  vm.runInContext(read('experiment-summary'),c);
  const metric=(spend,deep=2)=>({spend,deep,impressions:100,clicks:20});
  const arms=[{id:'a',role:'control',name:'原策略'},...['b','c','d','e'].map(id=>({id,role:'treatment',name:id}))];
  const place=(...costs)=>({latest:{date:'2026-12-01',groups:Object.fromEntries(costs.map((n,i)=>[arms[i].id,metric(n)]))}});
  const sample={arms,placements:[place(10,12,9,10),place(10,9,8,10)]};
  assert.match(c.externalDirectionBadge(sample),/正向 · 1\/3 组（33.3%）/);
  assert.match(c.externalDirectionBadge(sample),/1 组暂无可比结果/);
  assert.match(c.externalDirectionBadge({...sample,placements:[place(10,10,10)]}),/持平 · 正向 0\/2/);
  assert.match(c.externalDirectionBadge({...sample,placements:[place(10,8,10)]}),/负向 · 正向 0\/2/);
  c.companyProfile.primary_metric='cpa';
  assert.match(c.externalDirectionBadge({...sample,placements:[place(10,8,12,10)]}),/正向 · 1\/3/);
  c.companyProfile.primary_metric='ctr';
  assert.match(c.externalDirectionBadge(sample),/持平 · 正向 0\/3/);
  c.companyProfile.primary_metric='cost';
  assert.match(c.externalDirectionBadge({arms,placements:[{latest:day}]}),/正向 · 合并结果/);
  const row={experimentArms:arms.map(a=>({...a,sid:a.id}))};
  const w=(sid,change)=>({metric:'消耗',sid,controlSid:'a',change,comparison:'等流量变化',control:10,treatment:20});
  const readings=[w('b',2),w('b',-2),w('c',-1),w('d',0),w('e',null),{...w('e',15),metric:'点击'}];
  assert.match(c.workspaceDirectionBadge(row,readings),/正向 · 1\/3 组（33.3%）/);
  assert.match(c.workspaceDirectionBadge(row,[w('b',null)]),/待判断/);
  assert.equal(c.externalDirectionBadge({arms,placements:[{latest:null}]}),'');
});

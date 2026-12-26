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
  for(const name of ['experiment-core','group-report','segment-overview','experiment-summary','experiments','pool','member'])vm.runInContext(read(name),c);
  Object.assign(c,{reportToday:()=>'2026-12-09',experimentCalendar:()=>({first:'',last:'2026-12-08',excluded:new Map()}),
    knownArms:r=>r.experimentArms||[],trackPlacements:()=>[],scopedMetricGroups:()=>[]});
  // Use the actual entry templates with an empty workspace measurement series.
  vm.runInContext('completeDaily=completeSpendDays=()=>[];sidSpendReadings=dailyPeriodReading=()=>null;',c);
  for(const html of [c.experimentEntry(row,true)]){
    assert.match(html,/本段累计消耗/);assert.match(html,/策略 B 112 元 \/ 基线 100 元/);assert.match(html,/2026-12-08/);
  }
  for(const html of [c.poolExperimentCell(row),c.poolBoardExperiment(row),c.memberProjectList([{...row,segment:2}],'north')]){
    assert.match(html,/普通实验 · 正向 · 消耗 \+12%/);
    assert.doesNotMatch(html,/最近完整日消耗|100 元|112 元/);
  }
  const three={...row,experimentArms:[{id:'a',role:'control'},...['b','c','d'].map(id=>({id,role:'treatment'}))]};
  c.demoExternalSnapshot=()=>({...snapshot,arms:three.experimentArms,days:[{date:day.date,status:'ready',groups:{a:{spend:100},b:{spend:108},c:{spend:98},d:{spend:100}}}]});
  assert.match(c.experimentEntry(three,true),/>正向 \+8%</);
  for(const html of [c.poolExperimentCell(three),c.poolBoardExperiment(three)]){
    assert.match(html,/>普通实验 · 正向 · 消耗 \+8%<\/span>/);
    assert.doesNotMatch(html,/33.3%/);
  }
  assert.doesNotMatch(c.externalAvailabilityLabel({...row,visibility:'private'}),/112/);
  const byArm={...run,placements:[{placement:'A',status:'pending',latest:{date:day.date,groups:{a:{spend:0},b:{spend:10}}}},...run.placements.slice(1)]};
  const expanded=c.externalDayOverview(byArm,true);
  for(const s of ['基线 0 元','策略 B 10 元','后续待产出','搜索 · 已产出，无成对数据'])assert.ok(expanded.includes(s));
  assert.doesNotMatch(expanded,/Infinity|NaN/);
});

test('visible rows share one request, refresh in place and discard earlier results',async()=>{
  const registry=new Map(),pending=[],doc=new EventTarget();
  Object.assign(doc,{hidden:false,querySelector:()=>null});
  const ctx=vm.createContext({esc,document:doc,CustomEvent,
    customElements:{define:(n,cls)=>registry.set(n,cls)},HTMLElement:class{hasAttribute(){return false;}},
    externalRequest:(company,params)=>{const p=Promise.withResolvers();pending.push({company,params,...p});return p.promise;},
    setTimeout,clearTimeout,setInterval:()=>1,clearInterval:noop,groupNumber:(n,u)=>n+u,relativeLift:(a,b)=>100*(b-a)/a});
  for(const name of ['experiment-refresh','experiment-summary'])vm.runInContext(read(name),ctx);
  const Node=registry.get('experiment-availability'),settle=()=>new Promise(resolve=>setTimeout(resolve,160));
  const make=demand=>Object.assign(new Node(),{dataset:{company:'a',segment:'2',demand},hidden:true,isConnected:true});
  const sidebar=make('1'),cell=make('1'),other=make('2');
  for(const n of [sidebar,cell,other])n.connectedCallback();await settle();
  assert.equal(pending.length,1);assert.equal(pending[0].params.ids,'1,2');
  const notify=(company,demandId)=>ctx.emitExperimentRefresh({company,demandId,reason:'manual'});
  notify('b','1');notify('a','1');notify('a','1');await settle();
  assert.equal(pending.length,1,'wait for the existing company batch');
  pending[0].resolve({runs:[]});await settle();
  assert.equal(pending.length,2);assert.equal(pending[1].params.ids,'1');
  pending[1].resolve({runs:[run]});await new Promise(setImmediate);
  assert.equal(sidebar.dataset.externalReady,day.date);assert.equal(sidebar.innerHTML,cell.innerHTML);
  assert.equal(sidebar.hidden,false);assert.equal(other.hidden,true);
  doc.hidden=true;notify('a');await settle();assert.equal(pending.length,2);
  doc.hidden=false;doc.dispatchEvent(new Event('visibilitychange'));await settle();
  pending[2].resolve({runs:[]});await new Promise(setImmediate);
  assert.equal(sidebar.hidden,true);assert.equal(sidebar.dataset.externalReady,undefined);
  for(const n of [sidebar,cell,other])n.disconnectedCallback();
});

test('direction shows the largest favorable relative lift, its arm and placement, or the largest loss',()=>{
  const c=vm.createContext({esc,document:{addEventListener:noop},companyProfile:{primary_metric:'cost'}});
  for(const name of ['experiment-core','group-report','experiment-summary'])vm.runInContext(read(name),c);
  const metric=(spend,deep=2)=>({spend,deep,impressions:100,clicks:20});
  const arms=[{id:'a',role:'control',name:'原策略'},...['b','c','d'].map(id=>({id,role:'treatment',name:'策略 '+id}))];
  const place=(placement,...costs)=>({placement,latest:{date:'2026-12-01',groups:Object.fromEntries(costs.map((n,i)=>[arms[i].id,metric(n)]))}});
  const badge=(...placements)=>c.externalDirectionBadge({arms,placements});
  const mixed=badge(place('推荐',100,110,98,100),place('搜索',10,9,13,10));
  assert.match(mixed,/>正向 \+30%<\/span>/);
  assert.match(mixed,/策略 c · 对比原策略 · 搜索 · 2026-12-01/);
  assert.match(badge(place('推荐',10,9,6,10)),/>负向 -40%</);
  assert.match(badge(place('推荐',10,10,10)),/>持平 0%</);
  assert.match(badge(place('推荐',0,3)),/>正向 · 对照为 0</);
  assert.match(badge(place('推荐',0,0)),/>持平 · 对照为 0</);
  assert.match(badge(place('推荐',0,3),place('搜索',10,11)),/>正向 \+10%</);
  assert.match(badge({latest:day}),/>正向 \+12% · 合并结果</);
  assert.match(badge(place('推荐',100,108),{latest:day}),/>正向 \+8%</);
  assert.equal(badge({latest:null}),'');
  c.companyProfile.primary_metric='cpa';
  assert.match(badge(place('推荐',10,8,12,10)),/>正向 -20%</);
  c.companyProfile.primary_metric='ctr';
  const ctr=place('推荐',10,10);
  ctr.latest.groups.a={impressions:1000,clicks:10};
  ctr.latest.groups.b={impressions:1000,clicks:11};
  assert.match(badge(ctr),/>正向 \+10%</);
  ctr.latest.groups.a.impressions=0;
  assert.equal(badge(ctr),'');
});

test('workspace lift preserves traffic adjustment and computes a relative change for raw readings',()=>{
  const c=vm.createContext({esc,document:{addEventListener:noop},companyProfile:{primary_metric:'cost'}});
  for(const name of ['experiment-core','group-report','experiment-summary'])vm.runInContext(read(name),c);
  const row={experimentArms:['b','c','d'].map(sid=>({sid,role:'treatment'}))};
  const w=(sid,change)=>({metric:'消耗',sid,controlSid:'a',change,comparison:'等流量变化',control:10,treatment:20});
  const badge=(...readings)=>c.workspaceDirectionBadge(row,readings);
  assert.match(badge(w('b',2),w('c',-1),w('d',0),{...w('b',15),metric:'点击'}),/>正向 \+2%</);
  assert.match(badge(w('b',null)),/>待判断</);
  assert.match(badge({...w('b',null),comparison:'原值变化',control:80,treatment:84}),/>正向 \+5%</);
  assert.match(badge({...w('b',null),comparison:'原值变化',control:0}),/>正向 · 对照为 0</);
  assert.match(badge({...w('b',null),comparison:'原值变化',control:null}),/>待判断</);
});

test('DID net lift uses the control trend and keeps secondary metrics on the winning arm',()=>{
  const c=vm.createContext({esc,companyProfile:{primary_metric:'cost'}});
  vm.runInContext(read('experiment-summary'),c);
  const values=(cost,ctr)=>({cost:{effect:cost,reference:100},ctr:{effect:ctr,reference:10}});
  const did={start:'2026-11-20',end:'2026-11-27',comparisons:[
    {control:'a',treatment:'b',split:true,placement:'推荐',values:values(8,1)},
    {control:'a',treatment:'c',split:true,placement:'搜索',values:values(-2,9)}]};
  const html=c.compactExternalResult({...run,did},'did');
  assert.match(html,/DID 实验 · 正向 · 消耗 \+8%/);
  assert.match(html,/CTR \+10%/);assert.doesNotMatch(html,/90%/);
  assert.equal(c.compactExternalResult(run,'did'),'');
});

test('demand summaries put click and deep conversion changes directly after spend',()=>{
  const c=vm.createContext({esc,document:{addEventListener:noop},companyProfile:{primary_metric:'cost'}});
  for(const name of ['experiment-core','group-report','experiment-summary'])vm.runInContext(read(name),c);
  const comparison={control:{spend:100,clicks:40,deep:10,impressions:1000},treatment:{spend:108,clicks:44,deep:8,impressions:1200}};
  const ordinary=c.compactExternalResult({...run,placements:[{latest:comparison}]},'ordinary');
  const did={start:'2026-11-20',end:'2026-11-27',comparisons:[{placement:'推荐',control:'a',treatment:'b',split:true,
    values:{cost:{effect:8,reference:100},click:{effect:4,reference:40},deep:{effect:-2,reference:10},imp:{effect:200,reference:1000}}}]};
  const workspace=c.compactWorkspaceResult({},[{metric:'消耗',change:8,metrics:[{label:'曝光',lift:20},{label:'点击',lift:10},{label:'深转化',lift:-20}]}]);
  for(const html of [ordinary,c.compactExternalResult({...run,did},'did'),workspace]){
    const visible=html.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
    assert.match(visible,/消耗 \+8% 点击数 \+10% 转化数 -20% 曝光 \+20%/);
  }
  const incomplete=c.compactWorkspaceResult({},[{metric:'消耗',change:0,metrics:[{label:'点击',lift:0}]}]);
  assert.match(incomplete,/点击数 0%/);assert.match(incomplete,/转化数 —/);
  c.companyProfile.primary_metric='click';
  const clicks=c.compactExternalResult({...run,placements:[{latest:comparison}]},'ordinary');
  assert.equal((clicks.match(/点击数/g)||[]).length,1);
});


test('home table and cards use external results even when there are no workspace observations',()=>{
  const c=vm.createContext({esc,document:{addEventListener:noop},companyProfile:{primary_metric:'cost',metricLabel:'消耗'},
    window:{addEventListener:noop},defaultExperimentScope:'实验中',externalDidMetricSupported:()=>true});
  for(const name of ['experiment-core','group-report','experiment-summary','pool'])vm.runInContext(read(name),c);
  const latest={date:day.date,control:{spend:100,clicks:20,deep:10},treatment:{spend:125,clicks:24,deep:8}};
  const src={...run,placements:[{placement:'推荐',latest}]};
  const [r]=c.homeExternalReadings(src,null);
  assert.deepEqual([r.source,r.method,r.placement,r.control,r.treatment,c.deskChange(r),c.deskAux(r,'点击'),c.deskAux(r,'深转化')],
    ['external','ordinary','推荐',100,125,'+25%','+20%','-20%']);
  const w={start:'2026-12-01',intervention:'2026-12-04',end:'2026-12-08'};
  src.did={...w,comparisons:[{split:true,control:'a',treatment:'b',placement:'推荐',values:{cost:{reference:200,effect:-20},deep:{reference:0,effect:3}}}]};
  const [d]=c.homeExternalReadings(src,w);
  assert.deepEqual([d.method,d.control,d.treatment,c.deskChange(d),c.deskAux(d,'深转化')],['did',200,180,'-10%','+3次']);
  assert.match(c.homeReportAttrs(d),/data-summary-source="external" data-summary-method="did"/);
  assert.equal(c.homeExternalReadings(src,{...w,end:'2026-12-09'}).length,0);
});

test('segment overview follows the detail metric rows and keeps strategies in columns for AB and DID',()=>{
  const c=vm.createContext({esc,document:{addEventListener:noop}});
  for(const name of ['experiment-core','group-report','did','segment-overview'])vm.runInContext(read(name),c);
  const amounts=spend=>({spend,impressions:1000,clicks:15,deep:3});
  const pairs=['b','c'].map((treatment,i)=>({control:'a',treatment,first:'2026-12-01',last:'2026-12-05',n:5,a:amounts(100),b:amounts(110+i)}));
  const didPairs=pairs.map((p,i)=>({...p,pre:2,post:3,values:{cost:{reference:100,effect:i?-10:10},ctr:{reference:0,effect:0.25}}}));
  const run={arms:[{id:'a',name:'基线'},{id:'b',name:'策略 B'},{id:'c',name:'策略 C'}],overview:{places:2,pairs,didPairs}};
  const metrics=['消耗','曝光','点击','CTR','深转化','CVR','CPA'];
  for(const method of ['ordinary','did']){
    const html=c.overviewPanel(run,2,method);
    const matrix=html.split('<table>')[1].split('</table>')[0];
    assert.deepEqual([...matrix.matchAll(/<th scope="row">([^<]+)<\/th>/g)].map(match=>match[1]),metrics);
    assert.match(matrix.split('</thead>')[0],/策略 B.*策略 C/);
    if(method==='ordinary'){
      assert.match(matrix,/100 元<small class="overview-daily">日均 20 元<\/small><\/td><td>110 元<small class="overview-daily">日均 22 元<\/small><\/td><td class="exp-delta-up">\+10%/);
    }else{
      assert.match(matrix,/\+0.25 个百分点/);assert.match(matrix,/<td class="exp-delta-down">-10 元/);
      assert.match(matrix,/<th scope="col">推算值<\/th><th scope="col">实验值<\/th><th scope="col">净变化<\/th><th scope="col">相对净变化<\/th>/);
      assert.match(matrix,/100 元<\/td><td>110 元<\/td><td class="exp-delta-up">\+10 元<\/td><td class="exp-delta-up">\+10%/);
      assert.match(matrix,/\+0.25 个百分点<\/td><td class="exp-delta-flat">—/);
      assert.doesNotMatch(html,/<details>/);
    }
  }
});


test('DID overview keeps confirmed pre-switch samples separate from ordinary totals and explains a missing placement',()=>{
  const c=vm.createContext({esc,document:{addEventListener(){}},revDay:(date,n)=>new Date(Date.parse(date)+n*864e5).toISOString().slice(0,10),
    knownArms:s=>s.experimentArms,experimentCalendar:()=>({first:'2026-12-09',last:'2026-12-10',excluded:new Map([['2026-12-08','SID 切换日']])})});
  for(const name of ['experiment-core','group-report','did','segment-overview'])vm.runInContext(read(name),c);
  const arms=[{role:'control',sid:'c'},{role:'treatment',sid:'t'}],places=['feed','search'];
  const stage={number:1,sidStart:'2026-12-08',expStart:'2026-12-09',experimentArms:arms};
  const w={start:'2026-12-01',intervention:stage.sidStart,end:'2026-12-10',baselineScope:'same-sids'};
  const records=Array.from({length:10},(_,i)=>places.map(place=>({date:'2026-12-'+String(i+1).padStart(2,'0'),place,
    control:'c',treatment:'t',split:true,a:{spend:100},b:{spend:i<7?105:i===7?10000:110}}))).flat();
  const overview=rows=>c.browserSegmentOverview(stage,arms,places,rows,w,'workspace');
  const {pairs,didPairs}=overview(records).overview;
  assert.deepEqual([pairs[0].n,didPairs[0].pre,didPairs[0].post,didPairs[0].values.cost.effect],[2,7,2,10]);
  const partial=overview(records.filter(r=>r.place==='feed'||r.date>w.intervention));
  assert.equal(partial.overview.didEmpty.reason,'NO_BASELINE');
  assert.match(c.overviewPanel(partial,1,'did'),/基线期没有两组共同出数的完整日。部分版位已有数据/);
});

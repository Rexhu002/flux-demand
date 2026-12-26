import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const sample={preferenceSchema:1,homeOrder:['blockers','upcoming','decisions'],
  metricOrder:['valid_cpa','cpa','ctr','clicks','deep','spend'],
  reportOrder:['project','experiment','plan','status','evidence'],
  showOriginalWithExploration:true,showCoverage:true};
function page(){
  const values=new Map(),registry={};
  const ctx=vm.createContext({document:{addEventListener(){}},window:{addEventListener(){}},URL,Intl,
    esc:String,reportToday:()=>'2026-12-07',defaultExperimentScope:'实验中',customElements:{define(k,v){registry[k]=v;}},HTMLElement:class{},
    workspaceState:{access:{preferenceOwner:'person-A'}},companyId:'sim-one',demoMode:false,
    localStorage:{getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)}});
  for(const file of ['brief-metrics','preferences','experiment-core','group-report','workspace-profile','standup','project-brief','report-review','reports'])
    vm.runInContext(readFileSync(new URL('../dist/'+file+'.js',import.meta.url),'utf8'),ctx,{filename:file});
  vm.runInContext("companyProfile={company:'模拟公司',primary_metric:'cost'}",ctx);
  return {ctx,p:ctx.FlowPreferences,registry,values};
}

test('only versioned enumerations and booleans can cross spaces, no business text or identity in exports',()=>{
  const {p}=page();
  const valid=p.parse(JSON.stringify(sample));
  assert.equal(valid.metricOrder.length,8,'remaining report metrics stay available');
  assert.equal(valid.metricOrder[0],'valid_cpa');
  const encoded=p.serialize(valid);
  assert.doesNotMatch(encoded,/person-A|sim-one|模拟公司/);
  const invalid=[
    null,[],{}, {...sample,preferenceSchema:2}, {...sample,role:'owner'}, {...sample,threshold:20},
    {...sample,company:'foo'}, {...sample,instanceId:'sim-one'}, {...sample,sid:['A']},
    {...sample,homeOrder:['blockers','free text','decisions']},{...sample,reportOrder:['project','https://example.invalid']},
    {...sample,metricOrder:['ctr','ctr']},{...sample,metricOrder:['valid-cpa']},{...sample,metricOrder:[{metric:'ctr'}]},
    {...sample,metricOrder:[]},{...sample,showCoverage:'true'},{...sample,showOriginalWithExploration:1}
  ];
  for(const value of invalid){
    assert.throws(()=>p.parse(JSON.stringify(value)));
    assert.throws(()=>p.serialize(value));
  }
  assert.throws(()=>p.parse('{"__proto__":{},'+encoded.slice(1)));
  assert.throws(()=>p.parse('{"metricOrder":["secret"],'+encoded.slice(1)));
  assert.throws(()=>p.parse(' '.repeat(5000)+encoded));
  assert.throws(()=>p.parse('{broken'));
});

test('scope is rechecked before applying a preview, reset only clears the active person and respects the company export switch',()=>{
  const {ctx,p,values}=page(),before=p.scope();
  assert.equal(p.current(),null);
  const preview=p.parse(JSON.stringify(sample));
  assert.equal(values.size,0);
  p.save(before,preview);
  assert.equal(p.current().showCoverage,true);
  ctx.companyId='sim-two';
  assert.equal(p.current(),null);
  assert.throws(()=>p.save(before,preview));
  assert.throws(()=>p.save(before,null));
  p.save(p.scope(),preview);
  ctx.workspaceState.access.preferenceOwner='person-B';
  assert.equal(p.current(),null);
  ctx.workspaceState.access.preferenceOwner='person-A';
  ctx.demoMode=true;
  assert.equal(p.current(),null);
  ctx.demoMode=false;
  assert.equal(p.canExport(),true);
  vm.runInContext("companyProfile.portable_preferences_export='false'",ctx);
  assert.equal(p.canExport(),false);
  p.save(p.scope(),null);
  assert.equal(values.size,1);
  ctx.companyId='sim-one';
  assert.equal(p.current().showCoverage,true);
  values.set(before,JSON.stringify({...sample,credential:'unapproved'}));
  assert.equal(p.current(),null);
  ctx.workspaceState.access.preferenceOwner='';
  assert.equal(p.scope(),'');
  assert.throws(()=>p.save('',preview));
});

test('metric order is presentational, respects explicit templates and never manufactures quality or traffic',()=>{
  const {ctx,p}=page();
  const order=()=>vm.runInContext("orderedMetrics(groupMetrics).map(x=>x[1]).join(',')",ctx);
  assert.equal(order(),'cost,imp,click,ctr,deep,cvr,cpa');
  p.save(p.scope(),sample);
  assert.equal(order(),'cpa,ctr,click,deep,cost,imp,cvr');
  assert.equal(vm.runInContext("orderedMetrics(groupMetrics,['cost'])[0][1]",ctx),'cost');
  const a={segment:1,scope:{startDate:'2026-12-06',endDate:'2026-12-06',placements:['卡片'],aggregation:'group_sum',excludedDates:[]},
    qualityChecks:[],inferences:[],limitations:[],recommendations:[],coveredDays:1,eligibleDays:1,
    provenance:{coverage:'complete',dataThrough:'2026-12-06',provider:'sim'},skill:{id:'sample',version:'1'},
    receivedAt:'2026-12-07T12:01:00Z',generatedAt:'2026-12-07T12:00:00Z',arms:[{id:'a',role:'control',name:'A'},{id:'b',role:'treatment',name:'B'}],
    facts:[{key:'cpa',label:'普通 CPA',unit:'元',values:{a:31,b:30}}]};
  const view=()=>ctx.ProjectBrief.details(a,'ready',true);
  assert.match(view(),/普通 CPA/);
  assert.match(view(),/未提供有效 CPA/);
  a.facts.push({key:'valid_cpa',label:'有效 CPA',unit:'元',values:{a:34,b:41}});
  const rich=view();
  assert.doesNotMatch(rich,/未提供有效 CPA/);
  assert.ok(rich.indexOf('有效 CPA')<rich.indexOf('普通 CPA'));
  assert.match(rich,/41 元/);
  const run={aggregation:'source_group_sum',overview:{places:1},arms:[{id:'a',share:90},{id:'b',share:10}]};
  ctx.run=run;
  const panel=vm.runInContext("reportReview.panel(run,[{flow:reportReview.assess(run,{split:true,control:'a',treatment:'b'}),totalDays:1}])",ctx);
  assert.match(panel,/class="review-split" open/);
  assert.match(panel,/分流暂不能判断/);
  assert.match(panel,/缺少实际入组量/);
});

test('effective CPA uses exact receipt keys, primary scope and all arms, without changing source evidence',()=>{
  const {ctx,p}=page();
  const ordinary={key:'cpa',label:'普通 CPA',unit:'元',values:{a:23,b:24}};
  const valid={key:'valid-cpa',label:'获客成本（去重）',unit:'元',values:{a:34,b:0}};
  const a={segment:1,scope:{startDate:'2026-12-06',endDate:'2026-12-06',placements:['卡片'],aggregation:'sid_macro_mean',excludedDates:[]},
    qualityChecks:[],inferences:[],limitations:[],recommendations:[],coveredDays:1,eligibleDays:1,
    provenance:{coverage:'complete',dataThrough:'2026-12-06',provider:'sim'},skill:{id:'sample',version:'1'},
    receivedAt:'2026-12-07T12:01:00Z',generatedAt:'2026-12-07T12:00:00Z',arms:[{id:'a',role:'control',name:'A'},{id:'b',role:'treatment',name:'B'}],
    facts:[ordinary,valid]};
  const view=()=>ctx.ProjectBrief.details(a,'ready',true);
  const before=JSON.stringify(a);
  assert.ok(view().indexOf('普通 CPA')<view().indexOf('获客成本'));
  p.save(p.scope(),sample);
  const html=view();
  assert.ok(html.indexOf('获客成本')<html.indexOf('普通 CPA'));
  assert.doesNotMatch(html,/未提供有效 CPA|有效 CPA 缺少/);
  assert.match(html,/>0 元</);
  assert.equal(JSON.stringify(a),before);
  a.facts=[ordinary,{...valid,aggregation:'pooled_weighted'}];
  assert.match(view(),/仅有审计口径/);
  assert.equal(p.analysisView(a).lead,ordinary);
  a.facts=[ordinary,{...valid,values:{a:0,b:null}}];
  assert.match(view(),/有效 CPA 缺少 B/);
  assert.match(view(),/>缺失</);
  a.facts=[ordinary,{...valid,key:'other',label:'有效 CPA'}];
  assert.match(view(),/未提供有效 CPA/);
  const brief={...a,facts:[ordinary]};
  assert.match(p.analysisView(brief,true).notice,/没有读取全部指标/);
  assert.equal(p.analysisView({...brief,validCpa:'present'},true).notice,'');
  assert.match(p.analysisView({...brief,validCpa:'partial'},true).notice,/缺少 部分组/);
  assert.match(p.analysisView({...brief,validCpa:'missing'},true).notice,/未提供有效 CPA/);
  a.facts=[ordinary,valid,{...valid,key:'valid_cpa',values:{a:34,b:36}}];
  assert.match(view(),/多个有效 CPA/);
  assert.equal(p.analysisView(a).lead,ordinary);
  p.save(p.scope(),null);
  assert.doesNotMatch(view(),/多个有效 CPA/);
});

test('standup uses the same saved ordering for preview, copy and retained markdown even after resetting preferences',()=>{
  const {p,ctx}=page();
  p.save(p.scope(),sample);
  const draft=ctx.standupDraft({date:'2026-12-10',demands:[]});
  draft.items=[{title:'模拟项目',status:'状态样例',plan:'方案样例',experiment:'实验样例',references:[],groups:[]}];
  p.save(p.scope(),null);
  for(const result of [ctx.standupText(draft),ctx.standupText(draft,true),ctx.standupBody(draft),ctx.standupBody(draft,true)]){
    assert.ok(result.includes('实验样例')&&result.indexOf('实验样例')<result.indexOf('方案样例'));
    assert.ok(result.indexOf('方案样例')<result.indexOf('状态样例'));
  }
  const historical={items:draft.items};
  assert.ok(ctx.standupBody(historical).indexOf('状态样例')<ctx.standupBody(historical).indexOf('实验样例'));
});

test('weekly reorder retains every source and later copy edits target only the judgement',()=>{
  const {p,ctx}=page();
  p.save(p.scope(),sample);
  const item={id:1,title:'模拟项目',refs:[],details:[],lines:['状态　实验中','本周判断与下一步　继续观察','上次判断　暂缓','实验变化 15%'],
    progressLines:['实验变化 15%'],reportOrder:p.reportOrder()};
  p.save(p.scope(),null);
  const edited=ctx.weeklyCopyItem(item,{judgment:'后续核对'});
  const text=ctx.weeklyBriefText(edited),preview=ctx.weeklyPreview(edited);
  assert.match(text,/实验变化 15%[\s\S]*后续核对[\s\S]*暂缓[\s\S]*实验中/);
  assert.match(preview,/实验变化 15%[\s\S]*后续核对[\s\S]*暂缓/);
  assert.doesNotMatch(text,/继续观察/);
  assert.equal(item.lines[1],'本周判断与下一步　继续观察');
});

test('a late file selection cannot change the preview after switching company or superseding the import',async()=>{
  const {p,ctx,registry,values}=page(),el=new registry['flow-preferences']();
  el.isConnected=true;el.querySelector=()=>({focus(){}});
  el.connectedCallback();
  let finish;
  const text=()=>new Promise(resolve=>{finish=resolve;});
  const load=()=>el.onchange({target:{dataset:{},files:[{size:300,text}]}});
  const first=load();
  ctx.companyId='sim-two';el.syncAccount();ctx.companyId='sim-one';el.syncAccount();
  finish(JSON.stringify(sample));await first;
  assert.doesNotMatch(el.innerHTML,/导入预览/);
  const stale=load();
  await el.onchange({target:{dataset:{prefSwitch:'showCoverage'},checked:true}});
  finish(JSON.stringify(sample));await stale;
  assert.doesNotMatch(el.innerHTML,/导入预览/);
  assert.equal(p.current().metricOrder.includes('valid_cpa'),false);
  assert.equal(values.size,1);
});

test('confirming an import requires the current account, and a disabled export has no download button',async()=>{
  const {p,ctx,registry}=page(),el=new registry['flow-preferences']();
  vm.runInContext("companyProfile.portable_preferences_export='off'",ctx);
  el.isConnected=true;el.querySelector=()=>({focus(){}});
  el.connectedCallback();
  assert.doesNotMatch(el.innerHTML,/预览并导出/);
  await el.onchange({target:{dataset:{},files:[{size:300,text:async()=>JSON.stringify(sample)}]}});
  assert.match(el.innerHTML,/导入预览/);
  assert.equal(p.current(),null);
  ctx.workspaceState.access.preferenceOwner='person-B';
  el.onclick({target:{closest:()=>({dataset:{prefAction:'confirm'}})}});
  assert.equal(p.current(),null);
  ctx.workspaceState.access.preferenceOwner='person-A';
  assert.equal(p.current(),null);
});

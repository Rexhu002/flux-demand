import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

test('external DID isolates split and merged comparisons and excludes intervention and missing ratios',()=>{
  const elements=new Map();
  const context={document:{addEventListener(){}},window:{addEventListener(){}},relativeChange:()=>'',HTMLElement:class{},
    customElements:{define:(k,v)=>elements.set(k,v)},esc:String,
    revDay:(date,offset)=>new Date(Date.parse(date)+offset*86400000).toISOString().slice(0,10)};
  for(const file of ['experiment-core','did','group-report','experiments','inspect','experiment-report'])runInNewContext(readFileSync(new URL('../dist/'+file+'.js',import.meta.url),'utf8'),context);
  const Report=elements.get('external-experiment'),el=new Report();
  el.querySelector=()=>null;el.contains=()=>false;
  const date=n=>'2026-11-'+n;
  const w={start:date(20),intervention:date(23),end:date(26)};
  el.did={id:1,experimentId:'test',primaryMetric:'点击率',unit:'%',window:{...w,placements:[]},first:w.start,last:w.end,excluded:[date(20)]};
  const value=clicks=>({impressions:100,clicks,deep:1,spend:1});
  const groups=(c,t)=>({a:value(c),b:value(t)});
  el.data={source:'外部测试源',placement:'feed',didWindow:w,arms:[{id:'a',role:'control',name:'基线'},{id:'b',role:'treatment',name:'策略'}],
    days:[{date:date(20),status:'ready',groups:groups(1,99)},{date:date(21),status:'ready',groups:groups(10,15)},
      {date:date(22),status:'pending'},{date:date(23),status:'ready',groups:groups(0,99)},
      {date:date(24),status:'ready',groups:groups(12,22)},{date:date(25),status:'ready',groups:{a:{...value(0),impressions:0},b:value(20)}},
      {date:date(26),status:'ready',control:value(5),treatment:value(7)}]};
  el.draw();
  assert.match(el.innerHTML,/17.00%<\/td><td>22.00%<\/td><td class="exp-delta-up">\+5.00 个百分点<\/td><td class="exp-delta-up">\+29.41%/);
  assert.match(el.innerHTML,/各策略 DID 净变化/);assert.match(el.innerHTML,/逐日趋势/);
  assert.match(el.innerHTML,/DID 估计值　\+5\.00 个百分点/);
  assert.match(el.innerHTML,/干预前纳入 2026-11-21；干预后纳入 2026-11-24。/);
  assert.doesNotMatch(el.innerHTML,/data-did-setup/);
  el.didPair=JSON.stringify([false,'control','treatment']);el.draw();
  assert.match(el.innerHTML,/缺少干预前两组同日观测/);
  assert.match(el.innerHTML,/干预前纳入 无；干预后纳入 2026-11-26/);
});

test('citing external results preserves SID, the last true zero and pending dates at different periods',()=>{
  const registry=new Map(),ctx={document:{addEventListener(){}},window:{addEventListener(){}},HTMLElement:class{},customElements:{define:(key,ctor)=>registry.set(key,ctor)}};
  for(const file of ['experiment-core','group-report','experiment-report'])runInNewContext(readFileSync(new URL('../dist/'+file+'.js',import.meta.url),'utf8'),ctx);
  const Report=registry.get('external-experiment'),el=new Report(),metrics=spend=>({impressions:100,clicks:5,deep:1,spend});
  el.data={enabled:true,source:'外部测试',placement:'feed',aggregation:'source_group_sum',configVersion:'v1',arms:[
    {id:'a',role:'control',name:'对照',sids:['A']},{id:'b',role:'treatment',name:'策略',sids:['B']}],
    days:[{date:'2026-12-07',status:'ready',groups:{a:metrics(15),b:metrics(0)}},{date:'2026-12-08',status:'pending'}]};
  const week=el.citationLines('ordinary',{start:'2026-12-07',through:'2026-12-07'}).join(' ');
  assert.match(week,/SID A/);assert.match(week,/SID B/);assert.match(week,/0 元/);assert.match(week,/-100%/);
  assert.doesNotMatch(week,/12-08/);assert.match(el.citationLines('ordinary').join(' '),/12-08 · 待产出/);
});

test('external DID keeps the clicked arm in the preview, daily draft and saved quote, refusing a missing arm',()=>{
  const registry=new Map(),ctx={document:{addEventListener(){}},window:{addEventListener(){}},HTMLElement:class{},
    customElements:{define:(k,v)=>registry.set(k,v)},esc:String,companyProfile:{primary_metric:'cost'},
    revDay:(date,n)=>new Date(Date.parse(date)+n*86400000).toISOString().slice(0,10)};
  for(const file of ['experiment-core','did','group-report','experiments','experiment-summary','segment-overview','inspect','experiment-report','pool','report-reference']){
    runInNewContext(readFileSync(new URL('../dist/'+file+'.js',import.meta.url),'utf8'),ctx);
  }
  const Report=registry.get('external-experiment'),el=new Report();
  const w={start:'2026-12-08',intervention:'2026-12-09',end:'2026-12-10'};
  el.did={id:1,experimentId:'test',primaryMetric:'消耗',unit:'元',window:{...w,placements:[]},first:w.start,last:w.end,excluded:[]};
  const day=(date,n)=>({date,status:'ready',groups:{a:{spend:861+n},b:{spend:911+n},c:{spend:461+n}}});
  el.data={enabled:true,source:'模拟',placement:'推荐',dataThrough:w.end,didWindow:w,arms:[
    {id:'a',role:'control',name:'基线'},{id:'b',role:'treatment',name:'策略 B'},{id:'c',role:'treatment',name:'策略 C'}],
    days:[day(w.start,0),day(w.end,2)]};
  const [c]=ctx.externalDidCandidates({...el.data,overview:{didPairs:[{split:true,control:'a',treatment:'c',values:{cost:{reference:463,effect:0}}}]}});
  const r=ctx.homeDidReading(c,c.group,'推荐',w,'external');
  assert.match(ctx.homeReportAttrs(r),/data-summary-pair=.*"a","c"/);
  el.didPair=r.pairKey;
  const lines=el.citationLines('did'),preview=ctx.referencePreview(lines).split('<details>')[0];
  const text=ctx.referenceText({lines,date:w.end,method:'did',source:'external',segment:2,places:['推荐']});
  for(const message of [text,preview]){
    assert.match(message,/策略 C 相对 基线/);assert.doesNotMatch(message,/策略 B|消耗 0 元/);
    assert.match(message,/净变化 0 元（0%） · 实际日均 463 元 · 推算日均 463 元/);
    assert.match(message,/2026-12-10/);
  }
  el.data.arms.pop();
  assert.throws(()=>el.citationLines('did'),/原 DID 比较组已不可用/);
});

test('source switch maps placement and both SID sets in either direction without falling back to strategy B',()=>{
  const ctx={document:{addEventListener(){}},window:{addEventListener(){}},HTMLElement:class{},
    customElements:{define(){}},Option:class{},esc:String};
  for(const file of ['experiment-core','did','group-report','experiments','experiment-report'])runInNewContext(readFileSync(new URL('../dist/'+file+'.js',import.meta.url),'utf8'),ctx);
  const pair=(c,t)=>JSON.stringify([true,c,t]);
  const panels=['B','C1、C2','C1、C2'].map((s,i)=>({hidden:i!==0,dataset:{placement:i===2?'其他':'推荐',pair:pair('A',s),didResult:String(i)}}));
  const select={querySelector(){},prepend(){},closest(){return {hidden:false}}};
  const ws={querySelector:()=>select,querySelectorAll:()=>panels};
  const report={placement:'推荐',did:{window:{}},data:{arms:[
    {id:'a',role:'control',sids:['A']},{id:'b',role:'treatment',sids:['B']},{id:'c',role:'treatment',sids:['C2','C1']}]},
    didPair:pair('a','c'),draw(){this.drawn=this.didPair;}};
  const stack={nextElementSibling:ws,querySelectorAll:()=>[report],dataset:{}};
  ctx.syncDidFocus=()=>{};
  ctx.externalDidComparisons=()=>({pairs:['b','c'].map(t=>({key:pair('a',t)}))});
  assert.equal(ctx.transferDidChoice(stack,'workspace'),pair('A','C1、C2'));
  assert.deepEqual(panels.map(p=>p.hidden),[true,false,true]);
  report.didPair=pair('a','b');
  assert.equal(ctx.transferDidChoice(stack,'external'),pair('a','c'));
  assert.equal(report.drawn,pair('a','c'));
  panels[2].dataset.placement='推荐';
  assert.equal(ctx.transferDidChoice(stack,'workspace'),'');
  assert.ok(panels.every(p=>p.hidden));
  panels[1].hidden=false;
  report.data.arms[2].sids=['changed'];
  assert.equal(ctx.transferDidChoice(stack,'external'),'');
  assert.equal(report.drawn,'unmatched');
});

test('ordinary references carry the selected metric through weekly quotes, last-day merged results and frozen rechecks',()=>{
  const registry=new Map(),ctx={document:{addEventListener(){}},window:{addEventListener(){}},HTMLElement:class{},customElements:{define:(key,ctor)=>registry.set(key,ctor)}};
  for(const file of ['experiment-core','group-report','experiment-report','report-reference'])runInNewContext(readFileSync(new URL('../dist/'+file+'.js',import.meta.url),'utf8'),ctx);
  const Report=registry.get('external-experiment'),el=new Report();
  const metrics=(spend,deep)=>({impressions:2000,clicks:150,deep,spend});
  el.data={enabled:true,source:'模拟',aggregation:'source_group_sum',configVersion:'v1',placement:'feed',arms:[],
    days:[{date:'2026-12-07',status:'ready',control:metrics(1000,100),treatment:metrics(1100,125)}]};
  el.placement='feed';el.querySelector=()=>null;
  Object.assign(ctx,{companyId:'default',companyProfile:{primary_metric:'cost',metricLabel:'消耗'},
    experimentAnalysisMethod:'ordinary',reportPlacementScope:()=>({selected:['feed']})});
  const container={querySelector:()=>({querySelectorAll:()=>[el]})};
  const quote=ctx.referenceSummary({id:1},{number:1,analysisMetric:'cpa'},container,{start:'2026-12-07',through:'2026-12-07'});
  assert.equal(quote.analysisMetric,'cpa');assert.match(quote.lines.join(' '),/CPA 10 元 \/ 8.8 元 · 相对变化 -12%/);
  assert.match(quote.lines.at(-1),/对照组 CPA 10 元.*实验组 CPA 8.8 元/);
  assert.doesNotMatch(quote.lines.join(' '),/日均消耗/);
  ctx.companyProfile.primary_metric='ctr';
  assert.deepEqual(Report.citationLines({data:el.data,analysisMetric:quote.analysisMetric},'ordinary',quote.period),quote.lines);
  assert.match(el.citationLines('ordinary',null,'ctr').join(' '),/CTR 7.50%/);
  assert.match(el.citationLines('ordinary').join(' '),/日均消耗.*原值变化 \+10%/);
});

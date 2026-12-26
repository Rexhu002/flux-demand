import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const date=n=>'2026-12-'+String(n).padStart(2,'0');
const noon=n=>date(n)+'T12:00:00+08:00';
const today=date(11);
class FixedDate extends Date {
  constructor(...args){super(...(args.length?args:[FixedDate.now()]));}
  static now(){return Date.parse(noon(11));}
}
const files=['experiment-core','database','china-calendar','workflow','activity','workspace-profile','revenue','segment-model','segments','did','group-report',
  'experiments','manual-tracking','analysis-templates','experiment-summary','experiment-report','segment-overview',
  'inspect','demand-daily','standup-store','standup','report-reference','reports','pool','home','assistant','assistant-evidence'];
const scripts=files.map(file=>new vm.Script(readFileSync(new URL('../dist/'+file+'.js',import.meta.url),'utf8'),{filename:file+'.js'}));

function session(){
  const elements=new Map(),storage=new Map(),panels=new Map();
  const $=key=>{
    if(!panels.has(key))panels.set(key,{});
    return panels.get(key);
  };
  const c=vm.createContext({Date:FixedDate,URL,URLSearchParams,crypto,Blob,
    document:{querySelector(){return null;},addEventListener(){},getElementById(){return null;}},HTMLElement:class{},
    customElements:{define:(k,v)=>elements.set(k,v),get:k=>elements.get(k)},
    window:{addEventListener(){},location:{href:'https://demo.test/',pathname:'/',search:'',hash:''}},
    localStorage:{get length(){return storage.size;},key:i=>[...storage.keys()][i],
      getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)},
    history:{state:null,pushState(){}},experimentKeys:['experimentId'],companyId:'acme',browserCompanyProfiles:true,
    demoMode:false,rows:[],states:['实验中'],stateColors:[],pill:String,esc:String,icon:()=>'',view:{nav:'首页'},
    $,assistantReminderButton:()=>'',experimentPlatformButton:()=>'',dialog:{close(){}},render(){}});
  for(const script of scripts)script.runInContext(c);
  vm.runInContext("companyProfile={primary_metric:'cost',metricLabel:'消耗',threshold:10};"+
      "workspaceState={records:{demands:rows,reportHistory:[],assistantItems:[],revenue:[]},access:{}}",c);
  return c;
}

const day=(n,control,treatment)=>({date:date(n),values:[1000,1000,20,20,control,treatment,5,5],
  updatedAt:noon(n+1),confirmedAt:noon(n+1)});
const arms=sid=>['A',sid].map((sid,i)=>({role:i?'treatment':'control',sid,name:'组'+sid,share:50}));
const group=(placement,days,sid='B')=>({placement,days,name:'组'+sid,sid,controlSid:'A',share:50,controlShare:50});
function demand(...metricGroups){
  return {id:31,title:'素材优选',state:'实验中',sid:'B',sidStart:date(5),launchDate:date(8),
    owner:'小陈',created:noon(4),updated:noon(10),logs:[],experimentId:'x',primaryMetric:'消耗',unit:'元',
    experimentArms:arms('B'),metricGroups,placements:metricGroups.map(g=>g.placement)};
}
function text(html){return html.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();}

function places(){
  return demand(group('feed',[day(8,5,5000),day(9,100,80),day(10,100,0)]),
    group('search',[day(9,200,280),day(10,200,300)]),group('detail',[day(9,100,20)]));
}
function did(delayed){
  return {...demand(group('feed',[day(7,100,180),day(8,5,5000),day(9,120,240)])),
    partitionDelays:delayed?[{dt:date(10),sid:'B'}]:[],
    dailyMeasurements:[{experimentId:'x',metric:'消耗',unit:'元',date:date(10),placement:'feed',
      control:120,treatment:0,updatedAt:noon(11)}],
    didWindows:[{experimentId:'x',metric:'消耗',unit:'元',start:date(7),intervention:date(8),end:date(10),
      placements:['feed'],observationSource:'[0,"A","B"]'}]};
}

function detail(c,row,fragment){
  c.rows[0]=row;
  c.window.location.hash=fragment;
  c.restoreExperimentRoute();
  const html=text(c.experimentDetail(row));
  assert.ok(html.includes('实验数据概览'));
  return html.split('实验数据概览')[1].split('下载')[0];
}

function checkScreens(c,row,{control,treatment,change,start,end,method='ordinary',effect,
    metric='消耗',sid='B',segment=1,direction=change>0?'正向':'负向'}){
  c.rows[0]=row;
  const readings=c.homeReadouts(row,today);
  assert.equal(readings.length,1);
  const [r]=readings;
  const label=(change>0?'+':'')+change+'%';
  assert.deepEqual([r.source,r.method,r.metric,r.control,r.treatment,r.change,r.effect,r.start,r.date,r.placement],
    ['workspace',method,metric,control,treatment,change,effect,date(start),date(end),'全部版位']);
  assert.deepEqual(JSON.parse(r.pairKey),[true,'A',sid]);
  assert.equal(c.deskChange(r),label);
  const comparison=method==='did'?'DID 相对净变化':'相对变化';
  assert.ok(text(c.experimentGlanceCard(row,readings)).includes(comparison+' '+label));
  c.renderDemandGlance();
  assert.ok(text(c.$('#demand-glance').innerHTML).includes(label));
  const kind=method==='ordinary'?'普通实验':'DID 实验';
  for(const html of [c.poolExperimentCell(row),c.poolBoardExperiment(row)]){
    assert.ok(text(html).includes(kind+' · '+direction+' · '+metric+' '+label),text(html));
  }
  const directory=text(c.experimentEntry(row,true));
  assert.ok(directory.includes(direction+' '+label+' 工作区'),directory);
  assert.ok(directory.includes('组'+sid+' 对比 组A')&&directory.includes(metric+' · '+comparison+' · '+label),directory);
  const overview=detail(c,row,'#experiments/31/'+segment+'?source=workspace&method='+method);
  assert.ok(overview.includes('第 '+segment+' 段')&&overview.includes(date(start)+' 至 '+date(end)),overview);
  const net=method==='did'?(effect>0?'+':'')+effect+' 元 ':'';
  // Single-day spend is both a total and a daily mean. DID and CPA use their existing values.
  const amount=value=>value+' 元'+(method==='ordinary'&&metric==='消耗'&&start===end?' 日均 '+value+' 元':'');
  assert.ok(overview.includes(metric+' '+amount(control)+' '+amount(treatment)+' '+net+label),overview);
  return r;
}

function saved(q,n,previous=[]){
  return {...q,id:'q',date:previous[0]?.date||date(n),at:date(n)+'T05:00:00.000Z',meeting:true,week:true,previous};
}
async function compare(c,row,ref,changed){
  c.rows[0]=row;
  const dataset={id:'31',row:'31',ref:ref.id,at:ref.at,segment:String(ref.segment)};
  const output={isConnected:true},fresh=new (c.customElements.get('reference-freshness'))();
  const panel=new (c.customElements.get('reference-comparison'))();
  Object.assign(fresh,{dataset,isConnected:true});
  Object.assign(panel,{dataset,querySelector:()=>output});
  await fresh.check();
  await panel.check();
  assert.equal(fresh.textContent,changed?'引用的实验观测已有变化，可重新核对':'');
  assert.equal(output.textContent,undefined);
  if(!changed)assert.equal(text(output.innerHTML),'与引用时一致');
  return {prior:text(panel.innerHTML),current:text(output.innerHTML)};
}

test('ordinary uses the common complete days of the chosen placements and restores the quoted subset',async()=>{
  // All three placements share Dec 9 only. Dropping detail adds Dec 10 (including zero spend).
  const c=session(),row=places();
  const reading=checkScreens(c,row,{control:400,treatment:380,change:-5,start:9,end:9});
  const select=places=>detail(c,row,'#experiments/31/1?source=workspace&method=ordinary'+places.map(p=>'&placement='+p).join(''));
  const subset=select(['feed','search']);
  assert.match(subset,/feed、search.*2 个完整日.*消耗相对变化 \+10\.00%.*消耗 600 元 日均 300 元 660 元 日均 330 元 \+10%/);
  const quote=saved(c.referenceSummary(row,c.activeSegment(row),{querySelector:()=>null}),11);
  assert.deepEqual([...quote.places],['feed','search']);
  assert.equal(quote.period.through,date(10));
  assert.match(quote.lines[0],/2 个完整日.*消耗 600 元 \/ 660 元.*\+10%/);
  const all=await c.homeReadingReference(row,reading);
  assert.deepEqual([...all.places],['feed','search','detail']);
  assert.match(all.lines[0],/1 个完整日.*消耗 400 元 \/ 380 元.*-5%/);
  assert.match(select(['feed']),/消耗 200 元 日均 100 元 80 元 日均 40 元 -60%/);
  const withQuote={...row,reportReferences:[quote]};
  await compare(c,withQuote,quote,false);
  assert.equal(detail(c,withQuote,c.referenceLink(row,quote)),subset);
  for(const id of await snapshots(c,withQuote,11)){
    const {markdown}=await c.readArchivedReport(id);
    assert.match(markdown,/引用记录.*feed.*search.*消耗 600 元 \/ 660 元.*\+10%/);
    assert.match(markdown,/method=ordinary.*&placement=feed&placement=search\)/);
  }
});

test('DID excludes launch and delayed days, then recalculates and detects obsolete quotes',async()=>{
  // Pre 100/180. The post control mean is 120, so the predicted value is 200.
  // The new post value of 0 is supplied only by the matching daily record.
  const c=session(),first=did(true),next=did(false);
  const before=checkScreens(c,first,{method:'did',control:200,treatment:240,effect:40,change:20,start:7,end:9});
  const quote=saved(await c.homeReadingReference(first,before),10);
  assert.match(quote.lines.at(-1),/DID 估计值 \+40 元.*有效天数分别为 1\/1、1\/2/);
  await compare(c,{...first,reportReferences:[quote]},quote,false);
  const after=checkScreens(c,next,{method:'did',control:200,treatment:120,effect:-80,change:-40,start:7,end:10});
  await assert.rejects(c.homeReadingReference(next,before),/已更新/);
  const {prior,current}=await compare(c,{...next,reportReferences:[quote]},quote,true);
  assert.match(prior,/DID 估计值 \+40 元/);
  assert.match(current,/DID 估计值 -80 元.*有效天数分别为 1\/1、2\/2/);
  const updated=await c.homeReadingReference(next,after);
  assert.match(updated.lines.at(-1),/DID 估计值 -80 元.*干预后纳入 2026-12-09、2026-12-10/);
});

test('SID transition separates current assistant evidence from the archived experiment and its quote',async()=>{
  const c=session(),old={...demand(group('feed',[day(7,100,130)])),launchDate:date(6)};
  const reading=checkScreens(c,old,{control:100,treatment:130,change:30,start:7,end:7});
  const quote=saved(await c.homeReadingReference(old,reading),8);
  const next=c.switchSegment({...old,reportReferences:[quote]},
    {sid:'C',original:'B',start:date(9),reason:'切换',arms:arms('C')},noon(9),today);
  next.metricGroups=[group('feed',[day(9,5,5000),day(10,100,75)],'C')];
  checkScreens(c,next,{sid:'C',segment:2,control:100,treatment:75,change:-25,start:10,end:10});
  const rules=c.assistantRuleItems([next],today,{agenda:false,metrics:true,quality:false,threshold:null});
  assert.equal(rules.length,1);
  const [{segment,controlSid,sid,placement,episode}]=rules;
  assert.deepEqual([segment,controlSid,sid,placement,episode.phase,episode.lastDate],[2,'A','C','feed','active',date(10)]);
  assert.deepEqual([episode.metric,episode.control,episode.treatment,episode.change],['消耗',100,75,-25]);
  await assert.rejects(c.homeReadingReference(next,reading),/已更新/);
  await compare(c,next,quote,false);
  assert.match(detail(c,next,c.referenceLink(next,quote)),/第 1 段.*组B.*消耗 100 元 日均 100 元 130 元 日均 130 元 \+30%/);
});

test('CPA uses pooled costs and conversions, keeps its unit and treats lower as positive',async()=>{
  const c=session(),a=day(9,100,120),b=day(10,300,360);
  // Cost increases 20%, while CPA falls from 400 / 10 to 480 / 15.
  a.values.splice(6,2,1,6);b.values.splice(6,2,9,9);
  const row={...demand(group('feed',[a,b])),analysisMetric:'cpa'};
  const reading=checkScreens(c,row,{metric:'CPA',control:40,treatment:32,change:-20,direction:'正向',start:9,end:10});
  const quote=await c.homeReadingReference(row,reading);
  assert.equal(quote.analysisMetric,'cpa');
  assert.match(quote.lines[0],/CPA 40 元 \/ 32 元.*-20%/);
});

test('zero conversions and delayed partitions have distinct empty states for the same metric',()=>{
  const c=session(),a=day(9,100,120);
  a.values[7]=0;
  const row={...demand(group('feed',[a])),analysisMetric:'cpa'};
  for(const delayed of [true,false]){
    const current={...row,partitionDelays:delayed?[{dt:date(9),sid:'B'}]:[]};
    c.rows[0]=current;
    const readings=c.homeReadouts(current,today);
    assert.equal(readings.length,0);
    const reason=delayed?'等待完整日数据':'暂无可比数据';
    const entry=text(c.experimentEntry(current,true));
    assert.ok(entry.includes('CPA · '+reason),entry);
    const card=text(c.experimentGlanceCard(current,readings));
    assert.ok(card.includes('CPA '+reason),card);
    c.renderDemandGlance();
    const table=text(c.$('#demand-glance').innerHTML);
    assert.ok(table.includes(delayed?'1 项待出数':'0 项待出数 · 1 项暂无可比数据'),table);
    assert.ok(text(c.poolExperimentCell(current)).includes(reason));
    const overview=detail(c,current,'#experiments/31/1?source=workspace&method=ordinary');
    assert.match(overview,delayed?/等待.*完整日/:/1 个完整日.*CPA 暂无可比数据/);
  }
});

async function snapshots(c,row,n){
  c.rows[0]=row;
  const context=c.getStandupContext(new FixedDate(date(n)+'T14:00:00+08:00'));
  const daily=await c.saveStandupSnapshot(context,c.standupText(c.standupDraft(context),true));
  const p={...c.workPeriod('week',date(n),date(n)),scope:'实验中'};
  const draft=c.createWorkReport(p,{records:[]},[row]);
  assert.equal(await c.saveGeneratedReport(p,draft),true,draft.saveError);
  return [daily.id,draft.snapshotId];
}

test('daily and weekly archives retain the version available at each cutoff, including source links',async()=>{
  const c=session(),first=did(true),next=did(false);
  const previous=saved(await c.homeReadingReference(first,c.homeReadouts(first,today)[0]),10);
  const updated=saved(await c.homeReadingReference(next,c.homeReadouts(next,today)[0]),11,[previous]);
  const row={...next,reportReferences:[updated]};
  // The updated version is already in memory. Both exports must choose by cutoff.
  const early=await snapshots(c,row,10);
  const late=await snapshots(c,row,11);
  assert.equal(new Set([...early,...late]).size,4);
  // Read back the actual serialized snapshots, independent of the in-memory draft or current row.
  c.rows.length=0;
  vm.runInContext('workspaceState.records.reportHistory=[]',c);
  c.restoreBrowserReportSnapshots();
  const records=c.databaseRecords('reportHistory');
  assert.equal(records.length,4);
  for(const [ids,n,effect,days] of [[early,10,'+40','1/2'],[late,11,'-80','2/2']]){
    for(const [i,id] of ids.entries()){
      const record=records.find(r=>r.id===id);
      assert.equal(record.mode,i?'week':'standup');
      assert.deepEqual([...record.demandIds],[31]);
      const references=record.markdown.split('\n').filter(line=>line.startsWith('引用记录'));
      assert.equal(references.length,1);
      assert.ok(references[0].includes('第 1 段 ｜ 工作区数据 ｜ DID ｜ feed'));
      assert.ok(references[0].includes('DID 估计值 '+effect+' 元'));
      assert.ok(references[0].includes('有效天数分别为 1/1、'+days));
      assert.doesNotMatch(record.markdown,n===10?/DID 估计值 -80 元/:/DID 估计值 \+40 元/);
      const links=[...record.markdown.matchAll(/\[核对实验引用\]\(([^)]+)\)/g)];
      assert.equal(links.length,1);
      const [path,params]=links[0][1].split('?');
      assert.equal(path,'#experiments/31/1');
      assert.deepEqual(Object.fromEntries(new URLSearchParams(params)),
        {source:'workspace',method:'did',ref:'q',at:date(n)+'T05:00:00.000Z',placement:'feed'});
    }
  }
});

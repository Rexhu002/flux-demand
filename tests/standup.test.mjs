import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

function page(clipboard = {}) {
  const listeners = [];
  const status = {textContent:''};
  const browser = vm.createContext({Intl, URL, Blob, navigator:{clipboard}, window:{addEventListener(){}},
    document:{addEventListener(type,callback){if(type === 'click')listeners.push(callback);}},
    dialog:{querySelector:() => status},
    ClipboardItem:class {constructor(data){this.data=data;}},
    dhead:title=>'<h2>'+title+'</h2>',
    esc:value=>String(value ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')});
  for (const file of ['activity','china-calendar','workflow','did','segment-model','experiment-core','segments','experiments','revenue','reports','group-report','standup']) {
    vm.runInContext(readFileSync(new URL('../dist/'+file+'.js',import.meta.url),'utf8'),browser);
  }
  browser.companyProfile = {primary_metric:'cost'};
  browser.reportToday = () => '2025-04-16';
  const run = (code) => vm.runInContext(code,browser);
  return {browser,run,status,click:event=>listeners.at(-1)(event)};
}

const day = date => ({date,values:[400,100,40,10,80,22,4,1],traffic:[400,100],updatedAt:'2025-04-16T11:00:00+08:00'});
const group = {name:'低密度组',sid:'B2',controlSid:'A',share:20,controlShare:80,change:'降低频控',
  days:['2025-04-11','2025-04-12','2025-04-13','2025-04-14','2025-04-16'].map(day)};
const example = {id:81,title:'广告频次 <v2>',state:'实验中',sid:'B2',sidStart:'2025-04-12',launchDate:'2025-04-13',
  guardrail:'留存稳定',segmentHistory:[{sid:'B1',metricGroups:[{...group,name:'旧流量组'}]}],
  metricGroups:[group,{...group,name:'错误关联',sid:'B1'}],experimentArms:[{role:'control',name:'线上',sid:'A'},
    {role:'treatment',name:'低密度组',sid:'B2',strategy:'降低频控'}]};
function data(rows = [example]) {
  return {date:'2025-04-16',since:null,demands:rows,changes:new Map([[81,['修订分组']]])};
}

test('four-line draft reports active SID metrics over complete days and escapes rich-text content',() => {
  const {browser,run} = page();
  browser.context = data();
  const draft = run('standupDraft(context)');
  const item = draft.items[0];
  assert.match(item.stage,/第 2 段.*对照 A.*实验 B2/);
  assert.match(item.status,/实际上线 2025-04-13.*修订分组/);
  assert.match(item.plan,/降低频控/);
  assert.match(item.experiment,/计划流量 20%.*1 个完整日.*等流量消耗 \+10%.*留存稳定/);
  assert.equal(item.groups.length,1);
  assert.equal(item.groups[0].rows.length,7);
  assert.match(item.groups[0].range,/2025-04-14 至 2025-04-14/);
  browser.draft = draft;
  const html = run('standupBody(draft,true)');
  assert.match(html,/广告频次 &lt;v2&gt;/);
  assert.match(html,/<table[^>]*>[\s\S]*CVR[\s\S]*CPA/);
  assert.doesNotMatch(html,/<details|错误关联|B1/);
  assert.match(run('standupText(draft,true)'),/\| 消耗 \| 80 元 \| 22 元 \| \+10% \|/);
});

test('handles multiple placements, no valid split denominator, and a stage awaiting its first day',() => {
  const {browser,run} = page();
  const noSplit = {...group,placement:'导航',days:group.days.map(({traffic,...d})=>d),controlShare:null,share:null};
  browser.context = data([{...example,metricGroups:[noSplit,{...group,placement:'详情页',days:[]}]}]);
  const record = run('standupDraft(context).items[0]');
  assert.equal(record.groups.length,2);
  assert.match(record.experiment,/导航.*流量待补充.*日均消耗 对照 80 元 \/ 实验 22 元.*详情页.*等待首个完整日/);
  assert.equal(record.groups[0].rows[0].change,null);
  assert.match(record.groups[0].basis,/缺少有效分流量/);
  assert.equal(record.groups[1].rows.length,0);
});

test('non-experiment demands and empty incremental meetings retain clear states',() => {
  const {browser,run} = page();
  browser.context = data([{id:88,state:'开发中',title:'素材回传',planEnd:'2025-04-17',desc:'同步事件',dailyProgress:[{date:'2025-04-16',plan:'复用素材回调'}]}]);
  const item = run('standupDraft(context).items[0]');
  assert.match(item.status,/计划研发结束 2025-04-17/);
  assert.doesNotMatch(item.status,/上线/);
  assert.equal(item.plan,'复用素材回调');assert.equal(item.experiment,'尚未开展实验');
  browser.getStandupContext = () => ({...data([]),since:'2025-04-15T00:12:00Z'});
  let preview='';browser.openDialog = html=>{preview=html;};
  run('showStandup()');
  assert.match(preview,/上次日会后/);assert.match(preview,/没有需要汇报/);
  assert.match(preview,/data-standup-history/);assert.doesNotMatch(preview,/data-standup-copy/);
});

test('copies a pasteable rich chart and plain text before archiving and can retry a failed archive without recopying',async () => {
  const copied=[],saved=[];
  const {browser,run,status,click} = page({async write(items){copied.push(items);}});
  const context = data();browser.getStandupContext = () => context;
  browser.openDialog = ()=>{};
  browser.saveStandupSnapshot = async (...args) => {saved.push(args);if(saved.length===1)throw Error('offline');};
  click({target:{closest:()=>({hasAttribute:()=>true})}});
  browser.button = {disabled:false,textContent:''};
  await run('copyOpenStandup(button)');
  assert.match(status.textContent,/历史保存失败/);assert.equal(browser.button.textContent,'重试保存');
  assert.equal(copied.length,1);assert.equal(saved[0][0],context);
  const payload=copied[0][0].data;
  assert.match(await payload['text/html'].text(),/<table/);assert.match(await payload['text/plain'].text(),/消耗　80 元 \/ 22 元　\+10%/);
  assert.doesNotMatch(await payload['text/plain'].text(),/\| ---/);assert.match(saved[0][1],/\| 指标 \|/);
  await run('copyOpenStandup(button)');
  assert.equal(copied.length,1);assert.equal(saved.length,2);assert.match(status.textContent,/已保存/);
});

test('falls back to text-only clipboard when rich copy is rejected',async () => {
  let text='';
  const {browser,run} = page({async write(){throw Error('not supported');},async writeText(value){text=value;}});
  browser.context=data();
  await run('copyStandupClipboard(standupDraft(context),"整份日会")');
  assert.equal(text,'整份日会');
});

test('one deliberate open and each actual copy enter analytics; snapshot retries do not double-count',async()=>{
  const {browser,run,click}=page({async write(){}});
  browser.getStandupContext=()=>data();
  browser.openDialog=()=>{};
  browser.draftActivityKey=()=> 'draft-one';
  const events=[];browser.recordUsage=(action,key)=>events.push([action,key]);
  let saves=0;
  browser.saveStandupSnapshot=async()=>{if(++saves===1)throw Error('offline');};
  click({target:{closest:()=>({hasAttribute:()=>true})}});
  browser.button={disabled:false,textContent:''};
  await run('copyOpenStandup(button)');
  await run('copyOpenStandup(button)');
  await run('copyOpenStandup(button)');
  assert.deepEqual(events,[['standup.open','draft-one'],['standup.copy','draft-one'],['standup.copy','draft-one']]);
});

test('focus makes the same scoped note available in the preview and both clipboard formats',()=>{
  const {browser,run}=page();
  const note='复核旧段 SID B1，备忘 <样本>，16:00 复查';
  browser.context={...data(),focused:new Map([[81,[note]]])};
  const draft=run('standupDraft(context)');
  assert.match(draft.scope,/待跟进的 1 条关联需求/);
  assert.equal(draft.items[0].followups[0],note);
  browser.draft=draft;
  for(const mode of [true,false]){
    assert.ok(run('standupText(draft,'+mode+')').includes('今天跟进　'+note));
    assert.ok(run('standupBody(draft,'+mode+')').includes('&lt;样本&gt;'));
  }
  assert.match(draft.items[0].stage,/第 2 段.*B2/);
  assert.doesNotMatch(draft.items[0].experiment,/B1/);
});

test('a SID switch and tracking placement selection apply to the plan, conclusions and all standup outputs',()=>{
  const {browser,run}=page();
  browser.oldRow={...example,segmentHistory:[],sid:'B1',sidStart:'2025-04-10',logs:[],
    experimentArms:[{role:'control',name:'线上',sid:'A',strategy:'保持线上'},{role:'treatment',name:'旧组',sid:'B1',strategy:'旧段头像优先'}],
    metricGroups:[{...group,name:'旧组',sid:'B1',days:[day('2025-04-11')],note:'旧段结论'}],
    dailyProgress:[{date:'2025-04-11',design:'旧段头像优先'},{date:'2025-04-12',plan:'换组前会议讨论头像'}]};
  browser.newArms=[{role:'control',name:'线上',sid:'A',strategy:'保持线上'},
    {role:'treatment',name:'商品组',sid:'B2,B3',strategy:'新段商品图优先'},{role:'treatment',name:'页尾组',sid:'C7',strategy:'仅调整页尾'}];
  browser.next=run("switchSegment(oldRow,{sid:'B2,B3',original:'B1',start:'2025-04-12',reason:'切换商品策略',arms:newArms},'2025-04-12T12:00:00+08:00','2025-04-16')");
  const active={...group,sid:'B2,B3',name:'商品组',change:'新段商品图优先'};
  browser.context=data([{...browser.next,trackingPlacements:['导航'],metricGroups:[
    {...active,placement:'导航',note:'导航保留观察'}, {...active,placement:'详情页',note:'详情页建议下线'},
    {...active,sid:'C7',name:'页尾组',placement:'详情页',note:'建议下线页尾组'}]}]);
  browser.draft=run('standupDraft(context)');
  assert.equal(browser.draft.items[0].groups.length,1);
  for(const render of ['standupText(draft)','standupText(draft,true)','standupBody(draft,true)']){
    const text=run(render);
    assert.match(text,/新段商品图优先/);
    assert.match(text,/导航保留观察/);
    assert.match(text,/B2,B3/);
    assert.doesNotMatch(text,/旧段|B1|详情页|会议讨论头像|页尾|C7/);
  }
});

test('confirming a meeting retries the exact same snapshot after a mark failure without using the clipboard',async()=>{
  const {browser,run,status}=page(),context=data(),calls=[];
  browser.getStandupContext=()=>context;browser.openDialog=()=>{};
  browser.saveStandupSnapshot=async (c,md)=>{assert.equal(c,context);calls.push(md);return {id:'snapshot-1'};};
  browser.setReportMark=async(r,used)=>{assert.equal(r.id,'snapshot-1');assert.equal(used,true);if(calls.length===1)throw Error('offline');};
  browser.markButton={disabled:false};
  run('showStandup()');await run('confirmOpenStandup(markButton)');
  assert.match(status.textContent,/未能确认/);assert.equal(browser.markButton.disabled,false);
  await run('confirmOpenStandup(markButton)');
  assert.match(status.textContent,/已记录/);assert.equal(browser.markButton.disabled,true);
  assert.equal(calls[0],calls[1]);
});

test('stand-up uses the inherited segment observations, identifies the overlap and never applies the later plan to older days',()=>{
  const {browser,run}=page();
  const arms=[{role:'control',name:'对照',sid:'A',share:50},{role:'treatment',name:'实验',sid:'B',share:50}];
  const original={id:81,title:'分流调整',state:'实验中',sidStart:'2025-04-08',expStart:'2025-04-09',placements:['推荐'],sid:'B',
    experimentArms:arms,logs:[]};
  const switchAt='2025-04-14';
  const activate=mode=>browser.FlowSegmentModel.switchSegment(original,{sid:'B',original:'B',start:switchAt,
    reason:'更换对照组',arms:[{...arms[0],sid:'C'},arms[1]],expStartMode:mode},switchAt+'T10:00:00Z','2025-04-16');
  const readings=[9,10,11,12,13,14,15].map(n=>({
    date:'2025-04-'+String(n).padStart(2,'0'),updatedAt:'2025-04-16T03:00:00Z',
    values:[1000,1000,100,100,100,n===14?5000:n<14?50:200,10,10]}));
  const next=mode=>({...activate(mode),metricGroups:[{placement:'推荐',name:'实验',controlSid:'C',sid:'B',days:readings}]});
  const show=row=>{browser.context=data([row]);return run('standupDraft(context)');};
  const active=next('inherit'),draft=show(active),item=draft.items[0];
  assert.equal(item.groups[0].rows[0].treatment,'75 元');
  assert.match(item.groups[0].range,/2025-04-09 至 2025-04-15，6 个完整日/);
  assert.match(item.experiment,/原值变化 -25%/);
  assert.match(item.experiment,/暂停折算/);
  assert.match(item.experiment,/重叠.*2025-04-09.*2025-04-13/);
  assert.doesNotMatch(item.groups[0].basis,/变化按等流量计算/);
  assert.match(browser.standupText(draft,true),/新 SID 组合/);
  assert.match(browser.standupBody(draft,true),/原值变化 -25%/);
  const weekly=browser.reportExperiments([active],{start:'2025-04-09',through:'2025-04-15',weekly:true});
  assert.match(weekly.observations.join(' '),/原值变化 -25%/);
  assert.match(weekly.matrices[0].summary,/原值变化 -25%/);
  assert.match(weekly.matrices[0].summary,/暂停折算/);
  assert.match(show(next('follow')).items[0].experiment,/1 个完整日.*等流量消耗 \+100%/);
  vm.runInContext(readFileSync(new URL('../dist/standup-store.js',import.meta.url),'utf8'),browser);
  const updates=row=>browser.standupChanges(row,[],Date.parse('2025-04-16T01:00:00Z'),Date.parse('2025-04-16T04:00:00Z'),'2025-04-16').join(' ');
  assert.match(updates(active),/修订 6 个完整日/);
  assert.match(updates(next('follow')),/修订 1 个完整日/);
  const raw=activate('inherit');
  raw.sidDaily=readings.flatMap(d=>['C','B'].map(sid=>({sid,date:d.date,placement:'推荐',impressions:100,clicks:10,
    deep:1,spend:10,updatedAt:d.date==='2025-04-11'?d.updatedAt:'2025-04-16T00:00:00Z'})));
  for(const extra of [{sid:'旧'},{date:'2025-04-10',placement:'非本版位'},{date:switchAt}]){
    raw.sidDaily.push({...raw.sidDaily[0],...extra,updatedAt:'2025-04-16T03:00:00Z'});
  }
  assert.match(updates(raw),/修订 1 个完整日（2025-04-11）/);
});

test('stand-up retains the observed comparison, names missing controls and flags a suspect assignment separately',()=>{
  const {browser,run}=page();
  const arms=[{role:'control',name:'对照',sid:'A',share:25},{role:'control',name:'新增',sid:'C',share:25},
    {role:'treatment',name:'实验',sid:'B',share:50}];
  const days=['2025-04-14','2025-04-15'].map(date=>({...day(date),traffic:[5000,10],assignmentUnit:'user'}));
  browser.context=data([{id:81,title:'两对照',state:'实验中',sidStart:'2025-04-13',placements:['推荐'],sid:'B',experimentArms:arms,
    metricGroups:[{placement:'推荐',name:'实验',controlSid:'A',sid:'B',days}]}]);
  const item=run('standupDraft(context)').items[0];
  assert.match(item.experiment,/疑似分流异常.*暂停折算/);
  assert.match(item.experiment,/对照 SID C.*实验 SID B/);
  assert.equal(item.groups.length,1);
  assert.doesNotMatch(item.groups[0].basis,/缺少有效分流量|变化按等流量计算/);
  assert.match(item.evidence,/SID C \/ B.*缺配对日报/);
});

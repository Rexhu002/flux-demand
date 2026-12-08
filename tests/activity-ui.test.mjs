import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

function page(demoMode=false) {
  const requests=[];
  const ctx=vm.createContext({Blob,crypto,URLSearchParams,Intl,demoMode,companyId:'a',
    workspaceState:{access:{activity:{summary:true,usage:true,audit:true}}},
    document:{addEventListener(){}},fetch:async (url,opts)=>{requests.push({url,opts});return {ok:true};},
    reportToday:()=>'2026-12-02',revDay:(d,n)=>new Date(Date.parse(d+'T00:00:00Z')+n*86400000).toISOString().slice(0,10),
    esc:v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;'),
    standupText:d=>d.items.join('\n')});
  vm.runInContext(readFileSync(new URL('../dist/activity.js',import.meta.url),'utf8'),ctx);
  return {ctx,requests};
}

test('draft analytics reports only a stable anonymous content key and only for authenticated members',async()=>{
  const {ctx,requests}=page();
  const draft={items:['sensitive meeting text']};
  const key=await ctx.draftActivityKey(draft);
  assert.match(key,/^[a-f0-9]{64}$/);
  assert.equal(await ctx.draftActivityKey({...draft}),key);
  await ctx.recordUsage('standup.open',key);
  await ctx.recordUsage('standup.copy',key);
  const bodies=requests.map(r=>JSON.parse(r.opts.body));
  assert.deepEqual(bodies.map(b=>b.objectId),[key,key]);
  assert.notEqual(bodies[0].eventId,bodies[1].eventId);
  assert.ok(requests.every(r=>r.url==='/api/usage/events?company=a'&&!r.opts.body.includes('meeting text')));
  ctx.workspaceState.access.activity.usage=false;
  await ctx.recordUsage('experiment.view',3);
  assert.equal(requests.length,2);
  const demo=page(true);
  assert.equal(demo.ctx.draftActivityKey(draft),null);
  await demo.ctx.recordUsage('revenue.view');
  assert.equal(demo.requests.length,0);
});

test('timeline pages keep operation, effective, and data dates separate, escape values and trim legacy logs',async()=>{
  const {ctx}=page();
  const row={id:25,logs:[{text:'OLD PROGRESS',at:'2026-12-01T00:00:00Z'},{text:'DUPLICATE CLIENT LOG',at:'2026-12-02T00:00:00Z'}]};
  ctx.rows=[row];
  const changes=[{field:'sid',label:'SID 分组',before:'A',after:'<B>'}];
  const evt={id:2,at:'2026-12-02T01:15:00Z',actor:{kind:'service',label:'模拟同步'},delegatedBy:'owner',action:'experiment.data',label:'导入日报',
    changes,effectiveDate:'2026-12-01',dataStart:'2026-11-30',dataEnd:'2026-12-01',reason:'<原因>',segment:2};
  const seen=[];
  ctx.fetch=async url=>{seen.push(url);return {ok:true,json:async()=>({events:seen.length===1?[evt]:[],next:seen.length===1?2:null,legacyCount:1})};};
  const list={html:'',children:[],insertAdjacentHTML(_,html){this.html+=html;if(html)this.children.push({});}};
  const controls={innerHTML:'',querySelector:()=>null},status={textContent:''};
  const container={isConnected:true,dataset:{auditContainer:'25'},querySelector:key=>({'[data-audit-list]':list,'[data-audit-controls]':controls,'[data-audit-status]':status})[key]};
  assert.match(ctx.demandActivityTimeline(row),/操作记录/);
  await ctx.loadAudit(container);
  for(const term of ['第 2 段','模拟同步','owner','生效日 2026-12-01','统计日 2026-11-30 至 2026-12-01','&lt;B&gt;','&lt;原因&gt;']) assert.ok(list.html.includes(term),term);
  assert.ok(list.html.indexOf('OLD PROGRESS')>=0&&list.html.indexOf('OLD PROGRESS')<list.html.indexOf('导入日报'));
  assert.match(controls.innerHTML,/查看更多记录/);
  await ctx.loadAudit(container);
  assert.match(seen[1],/after=2/);
  assert.match(list.html,/OLD PROGRESS/);assert.doesNotMatch(list.html,/DUPLICATE CLIENT LOG/);
  ctx.workspaceState.access.restricted=true;
  list.html='';await ctx.loadAudit(container);
  assert.doesNotMatch(list.html,/OLD PROGRESS/);
});

test('7 and 30 day panels render cohort adoption, unique members and counts; demo samples never fetch',async()=>{
  const {ctx,requests}=page(true);
  const result={dataset:{},innerHTML:''};
  const section={isConnected:true,querySelector:()=>result,querySelectorAll:()=>[]};
  assert.match(ctx.activityUsagePane(),/模拟示例/);
  await ctx.loadUsage(section,7);
  assert.match(result.innerHTML,/打开 7 份 · 已复制 4 份/);
  assert.match(result.innerHTML,/查看经营监控/);
  await ctx.loadUsage(section,30);
  assert.match(result.innerHTML,/打开 24 份 · 已复制 13 份/);
  assert.equal(requests.length,0);
});

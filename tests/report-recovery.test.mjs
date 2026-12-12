import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {openDatabase} from '../server/sqlite.mjs';
import {workspaceApi} from '../server/api.mjs';

const source=file=>readFileSync(new URL('../dist/'+file+'.js',import.meta.url),'utf8');
const week='2026-12-07',today='2026-12-12';
const fields=(judgment,nextStep='')=>({judgment,nextStep,pinned:false,hidden:false});
const ref={id:'f',at:week,date:week,owner:'a',review:'2026-12-13',segment:1,action:'核对消耗',
  source:'workspace',method:'ordinary',meeting:true,week:true,result:'',state:'open',places:[],lines:[]};
const demand=id=>({id,title:'需求'+id,cat:'流量策略',state:'开发中',priority:'P1 高',owner:'a',rank:id,
  created:week,updated:week,logs:[{at:week,text:'创建需求'}],reportReferences:[ref]});

async function setup(t){
  const db=openDatabase(':memory:');t.after(()=>db.close());
  const request=(user,path,init)=>workspaceApi(new Request('http://local'+path,init),db,'',
    {issuer:'test',subject:user,owner:true},{preferenceOwner:user});
  const post=body=>request('a','/api/workspace',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const state=async user=>(await request(user||'a','/api/workspace')).json();
  const seed=await post({revision:0,changes:[1,2].map(id=>({c:'demands',k:String(id),v:demand(id)}))});
  assert.equal(seed.status,200);
  async function tab(user='b',storage=new Map()){
    let time=Date.parse(today+'T04:00Z');
    class Clock extends Date {constructor(...args){super(...(args.length?args:[time+=1000]));}}
    const writes=[],notices=[];
    const ctx=vm.createContext({
      Blob,crypto,Date:Clock,companyId:'default',defaultExperimentScope:'全部',companyProfile:{},demoMode:false,prs:[],cats:[],states:[],
      activityUuid:()=>crypto.randomUUID(),reportToday:()=>today,view:{nav:'需求空间'},rows:[],
      sessionStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
      document:{addEventListener(){},querySelector:()=>null,getElementById:()=>null},
      readDemands:JSON.parse,esc:String,render(){},toast:m=>notices.push(m),alert:m=>notices.push(m),
      matchesExperimentScope:()=>false,reviewDemandTransition(){},
      fetch:async(path,init)=>{
        const body=init.body&&JSON.parse(init.body);
        if(body)writes.push({body,key:init.headers['Idempotency-Key']});
        if(ctx.offline?.(body))throw Error('offline');
        const response=await request(user,path,init);
        if(body&&ctx.loseReply&&response.ok){ctx.loseReply=false;throw Error('lost reply');}
        return response;
      }
    });
    const run=s=>vm.runInContext(s,ctx);
    for(const file of ['database','pool','demand-daily','revenue','reports'])run(source(file));
    const app=source('app'),start=app.indexOf('async function save(next');
    run(app.slice(start,app.indexOf("document.addEventListener('submit'",start)));
    run('reportBusinessLines=()=>[]');
    const reload=()=>run("workspaceRequest('GET',undefined,'work').then(s=>{workspaceState=s;updateRowsFromDatabase()})");
    await reload();
    return {ctx,run,writes,notices,storage,reload};
  }
  return {tab,post,state};
}

test('after a merged save and failed refresh, editing the same or another row preserves the new follow-up',async t=>{
  const {tab,state,post}=await setup(t),{ctx,run}=await tab();
  const appended=await post({appendFollowup:{id:1,ref:'f',key:'note-1',action:ref.action,owner:ref.owner,
    note:'同事补充',expectedState:'open',state:'open'}});
  assert.equal(appended.status,200);
  let reads=0;
  ctx.offline=body=>!body&&++reads===2;
  const edit=(id,fields)=>ctx.save(ctx.rows.map(r=>r.id===id?{...r,...fields}:r));
  assert.ok(await edit(1,{title:'新标题'}));
  assert.equal(reads,2);
  assert.equal(ctx.rows[0].reportReferences[0].result,'同事补充');
  assert.equal(run("databaseRecords('demands')[0].reportReferences[0].result"),'同事补充');
  assert.ok(await edit(2,{title:'另一条'}));
  assert.ok(await edit(1,{priority:'P2 中'}));
  for(const user of ['a','b']){
    const [one,two]=(await state(user)).records.demands;
    assert.equal(one.title,'新标题');assert.equal(one.priority,'P2 中');assert.equal(two.title,'另一条');
    assert.deepEqual(one.reportReferences[0].notes.map(n=>n.text),['同事补充']);
  }
});

test('a delayed title acknowledgement rebases only the submitted version and preserves later typing',async t=>{
  const {tab,state}=await setup(t),{ctx,run,notices}=await tab();
  ctx.input={value:'第一版'};
  run("activeCell={id:1,field:'title',key:titleDraftKey(1),previous:rows[0].title,host:{querySelector:()=>input}}");
  ctx.render=()=>run('closeCell(true)');
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  const save=ctx.save;
  ctx.save=async rows=>{await gate;return save(rows);};
  const result=ctx.quickSave(1,'title',ctx.input.value,'需求1');
  ctx.input.value='正在写第二版';
  release();await result;
  assert.match(notices.at(-1),/尚未保存/);
  const draft=run('titleDrafts.get(titleDraftKey(1))');
  assert.equal(draft.value,'正在写第二版');assert.equal(draft.previous,'第一版');
  assert.equal((await state()).records.demands[0].title,'第一版');
});

for(const mode of ['weekly','daily'])for(const phase of ['before','after']){
  test(mode+' retry '+phase+' commit reuses the original body and request ID',async t=>{
    const {tab,state}=await setup(t),{ctx,writes}=await tab();
    const values={progress:'已核对',plan:'',design:'',decision:''};
    const save=()=>mode==='weekly'?ctx.persistWeekNote(1,week,'null',fields('已核对')):
      ctx.writeCollections({demands:ctx.rows.map(r=>r.id===1?ctx.writeDailyProgress(r,today,values,new ctx.Date().toISOString()):r)});
    if(phase==='before')ctx.offline=body=>!!body;else ctx.loseReply=true;
    await assert.rejects(save(),/offline|lost reply/);
    assert.equal((await state()).revision,phase==='before'?1:2);
    ctx.offline=null;await save();
    assert.equal(writes.length,2);assert.ok(writes[0].key);assert.deepEqual(writes[1],writes[0]);
    const saved=await state(),row=saved.records.demands[0];
    assert.equal(saved.revision,2);
    if(mode==='weekly')assert.equal(row.weeklyNotes[week].previous.length,0);
    else assert.equal(row.logs.filter(l=>l.text==='填写需求日报 '+today).length,1);
  });
}

test('a restored week draft accepts the matching saved copy but still flags a conflicting edit',async t=>{
  const {tab,state}=await setup(t),{ctx,storage}=await tab();
  const key=ctx.weekScratchKey(1,week),draft={base:'null',fields:fields('已提交')};
  ctx.writeWeekScratch(key,draft);ctx.loseReply=true;
  await assert.rejects(ctx.persistWeekNote(1,week,'null',draft.fields),/lost reply/);
  const fresh=await tab('b',storage);
  const saved=await fresh.ctx.persistWeekNote(1,week,'null',draft.fields);
  assert.equal(saved.judgment,'已提交');assert.equal(fresh.writes.length,0);
  fresh.ctx.writeWeekScratch(key,{base:'null',fields:fields('另一份')});
  await assert.rejects(fresh.ctx.persistWeekNote(1,week,'null',fields('另一份')),/已被更新/);
  const editor=fresh.ctx.weekEditor({id:1,week});
  assert.match(editor,/已提交/);assert.match(editor,/另一份/);assert.match(editor,/data-week-rebase/);
  assert.equal((await state()).revision,2);
});

test('same markdown with a structured next step creates a second immutable report and carries the action forward',async t=>{
  const {tab,state,post}=await setup(t),{ctx,run}=await tab();
  const p=run("Object.assign(workReportView,{mode:'week',date:reportToday()});currentWorkPeriod()");
  const first=await ctx.persistWeekNote(1,week,'null',fields('观察；下一步：复查'));
  const initial=ctx.generateWorkDraft(p);
  assert.ok(await ctx.saveGeneratedReport(p,initial));
  await ctx.persistWeekNote(1,week,JSON.stringify(first),fields('观察','复查'));
  const next=ctx.generateWorkDraft(p);
  assert.ok(await ctx.saveGeneratedReport(p,next));
  assert.equal(initial.markdown,next.markdown);assert.notEqual(initial.snapshotId,next.snapshotId);
  const history=(await state()).records.reportHistory;
  assert.equal(history.length,2);
  const saved=history.find(r=>r.id===next.snapshotId);
  assert.equal(saved.weekDecisions[0].nextStep,'复查');
  assert.equal((await post({appendReport:{...saved,weekDecisions:[]}})).status,409);
  await ctx.setReportMark(saved,true);
  const following=ctx.generateWorkDraft(ctx.workPeriod('week','2026-12-14','2026-12-16'));
  assert.deepEqual(Array.from(following.weeklyItems,r=>r.id),[1]);
  assert.ok(following.weeklyItems[0].lines.some(line=>line.includes('复查')));
});

test('a second administrator can independently restore the same file after a paused upload, once only',async t=>{
  const {tab,state,post}=await setup(t),a=await tab('a'),b=await tab('b');
  const backup={demands:[],tools:[],revenue:[],reportHistory:Array.from({length:11},(_,i)=>({
    id:'v'+i,mode:'day',start:today,end:today,scope:'全部',savedAt:today,markdown:'a'.repeat(800000)
  }))};
  a.ctx.offline=body=>body?.restore?.action==='part'&&body.restore.index===3;
  await assert.rejects(a.ctx.mergeBackup(backup),/3 \/ 11 包.*有效期/);
  const interrupted=(await state());
  assert.equal(interrupted.revision,1);assert.equal(interrupted.records.reportHistory.length,0);
  const start=a.writes[0].body.restore;
  const resumed=await (await post({restore:start})).json();
  assert.equal(resumed.received,3);assert.ok(resumed.expiresAt>Date.now());
  await assert.rejects(b.ctx.workspaceRequest('POST',{restore:{id:start.id,action:'commit'}}),{status:404});
  await b.ctx.mergeBackup(backup);
  assert.notEqual(start.id,b.writes.find(w=>w.body.restore?.action==='begin').body.restore.id);
  assert.equal((await state()).records.reportHistory.length,11);
  await b.ctx.mergeBackup(backup);
  assert.equal((await state()).revision,2);
});

test('matching legacy weekly snapshots remain reusable after structured actions are included in version IDs',async t=>{
  const {tab,state}=await setup(t),{ctx}=await tab();
  const period=ctx.workPeriod('week',today,today);
  const old=await ctx.createReportSnapshot(period,'week','全部','原版周报',[1]);
  old.weekDecisions=[{id:1,judgment:'观察',nextStep:'复核'}];
  await ctx.persistReportSnapshot(old);
  const same=await ctx.createReportSnapshot(period,'week','全部','原版周报',[1],old.weekDecisions);
  assert.equal(same.id,old.id);
  assert.equal(await ctx.persistReportSnapshot(same),false);
  assert.equal((await state()).records.reportHistory.length,1);
});

test('a changed daily note cannot reuse a lost acknowledgement or overwrite the first submission',async t=>{
  const {tab,state}=await setup(t),{ctx,writes}=await tab();
  const save=progress=>ctx.writeCollections({demands:ctx.rows.map(r=>r.id===1?
    ctx.writeDailyProgress(r,today,{progress,plan:'',design:'',decision:''},new ctx.Date().toISOString()):r)});
  ctx.loseReply=true;
  await assert.rejects(save('原稿'),/lost reply/);
  await assert.rejects(save('又一版'),{status:409});
  assert.notEqual(writes[0].key,writes[1].key);
  assert.equal((await state()).records.demands[0].dailyProgress[0].progress,'原稿');
});

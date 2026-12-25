import assert from 'node:assert/strict';
import test from 'node:test';
import '../dist/project-docs.js';
import '../dist/memory-model.js';
import '../dist/project-focus.js';
const {detect,dispositions,projectNotes}=ProjectFocus;
const at='2026-12-03T15:59:00.000Z',today='2026-12-04';
const stage={number:2},row={id:7,title:'模拟推荐卡',created:'2026-11-15',state:'实验中'};
const note={id:'n1',version:1,seq:1,segment:2,state:'open',personal:false,mine:true,at,kind:'hypothesis',text:'我怀疑素材会影响 CTR'};
const snapshot={segment:2,source:'external',method:'did',analysisMetric:'cost',period:{start:'2026-11-25',through:'2026-12-03'},
  overviewKey:'80-v29-x',pairedThrough:'2026-12-02',coverage:['策略 B 对比 基线 · 干预前 5/5 天 · 干预后 2/3 天'],lines:['净变化 0 元'],incomplete:true};
const block='分析快照 · 第 2 段\n'+snapshot.lines[0];
const body='## 对比范围\n\n## 实验数据\n'+block+'\n\n## 下一步';
const basis=ProjectDocs.basis(snapshot,block);
const doc={id:'sample',kind:'实验分析',title:'素材结论',body,version:1,basis,updated:'2026-12-04T12:20:00Z'};
const detectWith=options=>detect({row,stage,today,canSuggest:true,...options});
test('a focus question does not save a note and a concrete plan is not a question',()=>{
  for(const q of ['今天要关注什么','今天我要看什么？','此刻有什么提醒','有哪些需求值得关注','有哪些要我处理的？','今天我需要留意什么变化']){
    assert.equal(FlowMemory.attentionQuestion(q),true,q);
    assert.equal(FlowMemory.classify(q),'ask',q);
  }
  for(const q of ['今天要关注点击率','跟进人已处理','已经决定先看数据','为什么要关注什么指标？','上次为什么换组'])
    assert.equal(FlowMemory.attentionQuestion(q),false);
  assert.equal(FlowMemory.classify('今天要关注点击率'),'progress');
});
test('the answer reuses acknowledged revisions and links to one visible item per project',()=>{
  const queries=detectWith({notes:[{...note,kind:'blocker'}],snapshot});
  const muted=new Map();
  const global=ProjectFocus.reply(queries,{muted});
  assert.equal(global.lines.length,1);
  assert.equal(global.lines[0].source.id,row.id);
  assert.equal(global.privateOnly,true);
  muted.set(queries[0].id,'skip');
  const local=ProjectFocus.reply(queries,{muted,single:true});
  assert.deepEqual(local.lines.map(l=>l.source.type),['experiments']);
  assert.match(local.notice,/1 条已收起/);
  assert.doesNotMatch(JSON.stringify(local),/素材/);
  muted.set(queries[1].id,'skip');
  const none=ProjectFocus.reply(queries,{muted,single:true,warning:'实验概览读取失败'});
  assert.equal(none.lines.length,0);
  assert.match(none.notice,/读取失败/);
});
test('only intact snapshot blocks keep a document basis and previous revisions are preserved',()=>{
  const list=ProjectDocs.put([],{...doc,version:0},at);
  assert.equal(list[0].basis.scope,'overview');
  const edit=ProjectDocs.put(list,{...list[0],body:'写了开头。\n'+body+'\n明天再看。'},at);
  assert.deepEqual(edit[0].basis,basis);
  const changed=ProjectDocs.put(edit,{...edit[0],body:body.replace('0 元','42 元')},at)[0];
  assert.equal(changed.basis,undefined);
  assert.deepEqual(changed.previous.basis,basis);
  const text=ProjectDocs.put(list,{...list[0],kind:'会议纪要'},at)[0];
  assert.equal(text.basis,undefined);
  assert.equal(ProjectDocs.basis({...snapshot,overviewKey:''},block).scope,'selection');
  assert.equal(ProjectDocs.basis({...snapshot,period:null},block),undefined);
  for(const data of [{extra:'xx'},{last:'2027-01-01'},{through:'2026-02-30'},{scope:'hack'},{size:0},{mark:'fake'},{segment:-1},{metric:'other'}]){
    assert.throws(()=>ProjectDocs.validate([{...doc,basis:{...basis,...data}}]));
  }
  ProjectDocs.validate([{...doc,basis:undefined}]);
});
test('analysis cue requires observed pairs, survives real zero and separates selected ranges and archived segments',()=>{
  const cue=detectWith({snapshot})[0];
  assert.equal(cue.kind,'analysis');
  assert.match(cue.reason,/配对覆盖不全/);
  assert.match(cue.brief,/干预后 2\/3/);
  for(const opts of [{snapshot:undefined},{stage:{number:1}},{stage:{...stage,conclusion:'已记录'}},
    {stage:{...stage,experimentDecisions:[{outcome:'继续观察'}]}},{row:{...row,visibility:'private'}},
    {row:{...row,state:'暂停'}},{row:{...row,state:'已结束'}},{row:{...row,archived:true}},
    {snapshot:{...snapshot,lines:[]}},{snapshot:{...snapshot,pairedThrough:''}},{snapshot:{...snapshot,failed:true}},
    {docs:[doc]}])assert.deepEqual(detectWith({snapshot,...opts}),[]);
  for(const other of [{...doc,basis:{...basis,segment:1}},{...doc,basis:{...basis,scope:'selection'}},{...doc,archived:true}]){
    assert.equal(detectWith({snapshot,docs:[other]})[0].kind,'analysis');
  }
  const corrected={...snapshot,overviewKey:'80-y-x'};
  const revised=detectWith({snapshot:corrected,docs:[doc]})[0];
  assert.notEqual(cue.id,revised.id);
  assert.match(revised.title,/有变化/);
  assert.match(detectWith({snapshot:{...corrected,pairedThrough:'2026-12-03'},docs:[doc]})[0].title,/新.*配对日/);
});
test('current evidence can invite a human review without changing a hypothesis or using the wrong segment',()=>{
  const options={notes:[note],snapshot,docs:[doc]};
  assert.equal(detectWith(options)[0].kind,'review');
  assert.equal(note.state,'open');
  for(const n of [{state:'supported'},{segment:1},{mine:false},{personal:true},{at:'2027-01-01'},{state:'withdrawn'}]){
    assert.equal(detectWith({...options,notes:[{...note,...n}]}).length,0);
  }
  const link={...note,doc:{id:doc.id,version:1}};
  assert.deepEqual(detectWith({...options,notes:[link]}),[]);
  assert.match(detectWith({notes:[link],docs:[{...doc,version:2}]})[0].reason,/从 v1 更新至 v2/);
  assert.deepEqual(detectWith({notes:[link],docs:[{...doc,archived:true,version:2}]}),[]);
});
test('state changes are proposals only, limited to the author, current segment and absence of newer status events',()=>{
  const text='项目已暂停',progress={...note,kind:'progress',text};
  const notes=projectNotes([progress]).items;
  assert.equal(detectWith({notes})[0].desired,'暂停');
  assert.equal(row.state,'实验中');
  for(const arg of [{canSuggest:false},{row:{...row,state:'暂停'}},{notes:[{...progress,segment:1}]},
    {row:{...row,logs:[{at:'2026-12-05',text:'状态由「暂停」调整为「实验中」'}]}},
    {row:{...row,logs:[{at:'2026-12-05',text:'确认需求状态（如流） 暂停 → 实验中'}]}},
    ...['是否暂停？','计划下周暂停','假设暂停项目','项目未暂停','项目已恢复'].map(s=>({notes:projectNotes([{...progress,text:s}]).items}))]){
    assert.deepEqual(detectWith({notes,...arg}),[]);
  }
  const later={...progress,id:'n2',text:'项目已进入实验阶段',seq:3};
  assert.deepEqual(detectWith({notes:projectNotes([progress,later]).items}),[]);
  assert.deepEqual(projectNotes([{...progress,mine:false}]).items,[]);
});
test('linked feedback replaces an unresolved blocker, due items do not repeat within a project',()=>{
  const blocker={...note,kind:'blocker'},lead={label:'跟进',text:'去复核',date:today,feedback:{sourceMemory:{id:'n1'}}};
  assert.equal(detectWith({notes:[blocker]})[0].kind,'blocker');
  const cues=detectWith({notes:[blocker],work:{lead,recorded:[lead]}});
  assert.deepEqual(cues.map(r=>r.kind),['due']);
  assert.deepEqual(detectWith({notes:[{...blocker,state:'resolved'}]}),[]);
});
test('look for status evidence before the ordinary per-kind cap, stop at a clear recovery, and keep the scope narrow',()=>{
  const progress={...note,kind:'progress',text:'项目已暂停'};
  const rows=[progress,...Array.from({length:110},(_,i)=>({...progress,id:'p'+i,seq:i+2,text:'每日对账 '+i}))];
  const check=(...more)=>projectNotes([...rows,...more.map((n,i)=>({...progress,id:'other'+i,seq:120+i,...n}))],{segment:2,personal:false});
  const targets=(...extra)=>check(...extra).items.map(n=>n.hint).filter(Boolean);
  assert.deepEqual(targets(),['暂停']);assert.equal(check().limited,false);
  for(const text of ['项目已恢复','项目取消暂停','实验已重启','需求已经恢复了。']){
    assert.deepEqual(targets({text}),[],text);
  }
  for(const text of ['是否恢复？','下周可能恢复','素材回传已恢复','上周项目已恢复','项目已恢复了吗？','项目未恢复','实验数据已恢复']){
    assert.deepEqual(targets({text}),['暂停'],text);
  }
  const resume={text:'项目已恢复'};
  for(const overrides of [{mine:false},{segment:1},{personal:true},{state:'withdrawn'},{origin:{kind:'message'}},{kind:'hypothesis'}]){
    assert.deepEqual(targets({...resume,...overrides}),['暂停']);
  }
  assert.deepEqual(targets({kind:'decision',text:'今天开始实验'}),['实验中']);
  const terms=['项目已暂停','项目已进入实验阶段','已经开始实验','研发开工','研发开始开发','项目已进入开发阶段','项目已结束'];
  for(const text of terms)assert.deepEqual(targets({text}),[FlowMemory.statusHint({...progress,text},'')],text);
  const limited=check(...Array.from({length:ProjectFocus.statusLimit},()=>({text:'计划下周取消暂停'})));
  assert.equal(limited.limited,true);assert.deepEqual(limited.items,[]);
});
test('a closed follow-up only invites its author to verify the exact blocker revision',()=>{
  const blocker={...note,kind:'blocker'};
  const done={id:'finished',status:'已处理',sourceMemory:{id:note.id,version:note.version},updatedAt:at,demandId:row.id};
  const prompt=(n=blocker,completed=done)=>detectWith({notes:[n],work:{completed:[completed]}})[0];
  assert.equal(prompt().action,'核对解决情况');
  assert.equal(prompt({...blocker,mine:false}).action,'查看跟进');
  assert.equal(prompt({...blocker,version:2}).action,'查看跟进');
  assert.equal(prompt(blocker,{...done,demandId:8}).done,undefined);
  assert.equal(prompt({...blocker,state:'resolved'}),undefined);
  assert.deepEqual(detectWith({notes:[blocker],work:{completed:[done],recorded:[{feedback:{...done,status:'跟进中'}}]}}),[]);
});
test('an acknowledgement is scoped to its current revision and a snooze expires on the next Beijing day',()=>{
  const id=detectWith({snapshot})[0].id,other=detectWith({snapshot:{...snapshot,overviewKey:'a-z-e'}})[0].id;
  const st=[{id,until:'2026-12-05'},{id:other,until:'skip'},null,{id:'invalid',until:'never'}];
  assert.equal(dispositions(st,today).size,2);
  assert.equal(dispositions(st,'2026-12-05').has(id),false);
  assert.equal(dispositions(st,'2026-12-05').has(other),true);
  assert.equal(dispositions('invalid',today).size,0);
  assert.notEqual(id,detectWith({snapshot,row:{...row,id:15}})[0].id);
});
test('explicit wait for complete pairs respects actual coverage, failures, latest version and original segment',()=>{
  const waiting={...note,text:'我怀疑分流有变化，等数据齐全后复核'};
  const notes=projectNotes([waiting]).items;
  assert.ok(notes[0].wait);
  assert.equal(ProjectFocus.waits('不用等数据齐全，今天先查'),false);
  assert.equal(ProjectFocus.waits('等本段完整日数据补齐再看'),true);
  const options={notes,snapshot,docs:[doc]};
  assert.deepEqual(detectWith(options),[]);
  const ready={...snapshot,incomplete:false};
  const complete=detectWith({...options,snapshot:ready});
  assert.equal(complete[0].kind,'review');
  assert.equal(complete[0].doc.id,doc.id);
  assert.match(complete[0].reason,/不代表假设已获支持/);
  for(const partial of [{segment:3},{incomplete:undefined},{failed:true}]){
    assert.deepEqual(detectWith({...options,snapshot:{...ready,...partial}}),[]);
  }
  assert.equal(detectWith({...options,notes:[{...notes[0],segment:1}],snapshot:ready}).length,0);
});
test('a pending change never becomes a status assertion and does not prompt a duplicate proposal',()=>{
  const topic={status:1,groups:1,schedule:0,stale:1,updates:2,newest:today};
  const notes=projectNotes([{...note,kind:'progress',text:'项目已暂停'}]).items;
  const pending=detectWith({topic,notes});
  assert.deepEqual(pending.map(p=>p.kind),['proposal']);
  assert.match(pending[0].title,/2 条待确认/);
  assert.match(pending[0].reason,/重新核对/);
  assert.equal(detectWith({row:{...row,visibility:'private'},topic}).length,0);
  assert.notEqual(pending[0].id,detectWith({topic:{...topic,updates:3}})[0].id);
  assert.equal(row.state,'实验中');
});

test('present-state questions stay read-only, separating facts, plans and exact status wording',()=>{
  for(const q of ['项目状态','项目目前是什么状态？','当前需求是什么状态','项目状态如何','现在到哪一步了','目前到了哪个阶段？',
    'AD-55 是不是还在实验中？','现在暂停了吗','研发开工了吗','有没有开始实验','该项目已结束？','现在恢复了没']){
    assert.equal(FlowMemory.statusQuestion(q),true,q);
    assert.equal(FlowMemory.classify(q),'ask',q);
    assert.equal(FlowMemory.statusHint({...note,text:q,kind:'progress'},''),'',q);
  }
  for(const q of ['状态改为暂停','项目已暂停','项目已恢复','决定先暂停','上次为什么暂停？','现在是什么状态需要讨论',
    '项目目前卡住了','下周计划开始实验','实验数据是什么状态','文档现在到哪一步了','分组调整到哪一步了','待确认有几个状态变更？',
    '我们考虑后面要不要暂停？','怎么修改状态','项目状态改为实验中','要不要放量实验？'])
    assert.equal(FlowMemory.statusQuestion(q),false,q);
});
test('reviewed sources flag only an earlier linked task, never infer completion or duplicate its due item',()=>{
  const prior={id:'f1',demandId:7,status:'跟进中',sourceMemory:{id:'n1',version:1},
    updatedAt:'2026-12-02T00:00:00Z',dueDate:today,text:'把结果贴回群里'};
  const next=(f=prior)=>({text:f.text,date:today,feedback:f});
  const inspect=(n,f=prior)=>detectWith({notes:[n],work:{recorded:[next(f)],lead:next(f)}});
  for(const [kind,states] of [['blocker',['resolved']],['hypothesis',['supported','refuted']]]){
    for(const state of states){
      const closed={...note,version:2,kind,state,mine:false,result:'不附带原始结论'};
      const local=projectNotes([closed],{pending:[prior]});
      assert.deepEqual(local,projectNotes([closed],{linkedOnly:true}));
      assert.doesNotMatch(JSON.stringify(local),/原始结论|怀疑|作者|mine|document/);
      assert.deepEqual(projectNotes([closed]).items,[]);
      const list=inspect(local.items[0]);
      assert.equal(list.length,1);
      assert.equal(list[0].kind,'reconcile');
      assert.equal(list[0].work.feedback.id,'f1');
      assert.match(list[0].brief,kind==='blocker'?/阻塞已解决/:/假设已复核/);
      assert.equal(list[0].stale,false);
      assert.equal(inspect({...closed,version:4})[0].stale,true);
      assert.equal(prior.status,'跟进中');
      for(const change of [{personal:true},{state:'withdrawn'},{state:'open'},{version:1},{id:'n2'}])
        assert.ok(!inspect({...closed,...change}).some(item=>item.kind==='reconcile'));
      for(const edit of [{demandId:42},{sourceMemory:null},{sourceMemory:{id:'other',version:1}},{status:'已处理'},
        {updatedAt:'2026-12-04T00:00:00.000Z'}])assert.ok(!inspect(closed,{...prior,...edit}).some(item=>item.kind==='reconcile'));
    }
  }
  const closed={...note,state:'resolved',kind:'blocker',version:2};
  const other=next({...prior,id:'f2',sourceMemory:undefined});
  const work={recorded:[next(),next(),other],lead:other};
  assert.deepEqual(detectWith({notes:[closed],work}).map(x=>x.kind),['reconcile','due']);
  for(const edit of [{visibility:'private'},{archived:true},{state:'已结束'}]){
    assert.ok(!detectWith({notes:[closed],row:{...row,...edit},work}).some(item=>item.kind==='reconcile'));
  }
});

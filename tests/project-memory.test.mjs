import test from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '../server/sqlite.mjs';
import {workbenchApi} from '../server/member-access.mjs';
import '../dist/memory-evidence.js';
const root={owner:true,issuer:'sites',subject:'rex'},admin={issuer:'sites',subject:'team-admin'},member={issuer:'sites',subject:'viewer'};
const date='2026-12-03T01:00:00.000Z',entry='/api/project-memory?id=1';
const doc={id:'plan',title:'方案',body:'策略 B 关注素材，策略 C 关注转化。',kind:'方案',version:1,updated:date};
const row={id:1,owner:'',title:'推荐卡排序',priority:'P1 高',cat:'广告体验',state:'待排期',created:'2026-12-01',updated:'2026-12-01',logs:[],projectDocs:[doc]};
const change=v=>({c:'demands',k:'1',v});
async function ok(result,status=200){
  const response=await result,data=await response.json();
  assert.equal(response.status,status,JSON.stringify(data).slice(0,200));return data;
}
async function setup(t){
  const db=openDatabase(':memory:');t.after(()=>db.close());
  db.batch([db.prepare("INSERT INTO company_profiles(id,name,markdown,version) VALUES('west','模拟空间','-',1)")]);
  const sql=(query,...params)=>db.prepare(query).bind(...params).all().results;
  function call(path=entry,body,who=root,company='default',headers={}){
    const url=new URL(path,'https://local.example');url.searchParams.set('company',company);
    const request=new Request(url,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...headers},
      ...(body?{body:JSON.stringify(body)}:{})});
    return workbenchApi(request,db,{},'',who);
  }
  const edit=(revision,v,company)=>ok(call('/api/workspace',{revision,changes:[change(v)]},root,company));
  await edit(0,row);await edit(0,row,'west');
  const {version}=await ok(call());
  const add=(eventId,extra={})=>({eventId,op:'add',text:'怀疑本次样本偏小',kind:'hypothesis',demandVersion:version,...extra});
  const update=(prior,op,extra={})=>({eventId:crypto.randomUUID(),id:prior.id,baseVersion:prior.version,op,demandVersion:version,...extra});
  const grant=(revision,who,roleId)=>ok(call('/api/team-access',{revision,operation:{type:'saveMember',id:who.subject,
    subject:who.subject,displayName:'成员'+revision,roleId,demandIds:[],revenueScopes:[],expiresAt:null}}));
  return {db,sql,call,add,update,edit,version,grant};
}
test('a scoped model turn rechecks the project and the selected current notes at dispatch and response boundaries',async t=>{
  const {db,call,add,update,edit,version}=await setup(t);
  const notes=[],guard={id:1,version,notes};
  const env={ONE_API_BASE_URL:'https://mock.example/v1',ONE_API_KEY:'example',
    ONE_API_COMPANIES:JSON.stringify({west:{baseUrl:'https://other.example/v1',key:'example'}})};
  const received=[];
  let revise;
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if(url.endsWith('/models'))return Response.json({data:[{id:'mock'}]});
    received.push(JSON.parse(options.body));
    if(revise)await revise();
    return Response.json({choices:[{message:{content:'模型回答占位'}}]});
  });
  const send=(project=guard,company='default',who=root)=>workbenchApi(new Request('https://local.example/api/assistant/chat?company='+company,{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({model:'mock',question:'准备复核',context:'授权范围内的材料',project})
  }),db,env,'',who);
  await ok(send(guard,'default',member),403);
  for(const bad of [null,{...guard,extra:1},{...guard,id:'1'},{...guard,version:''},{...guard,notes:[{id:'a',version:0}]},
    {...guard,notes:[{id:'a',version:1},{id:'a',version:2}]},{...guard,notes:[{id:'a',version:1,text:'禁止'}]}])
    await ok(send(bad),400);
  const stale=await ok(send({...guard,version:'old'}),409);
  assert.equal(stale.notSent,true);assert.equal(received.length,0);
  assert.equal((await ok(send())).answer,'模型回答占位');
  const record=(await ok(call(entry,add('only-this-company')))).item;
  notes.push({id:record.id,version:1});
  const other=(await ok(call(entry,null,root,'west'))).version;
  await ok(send({...guard,version:other},'west'),409);
  assert.equal(received.length,1);
  await ok(send());
  assert.doesNotMatch(JSON.stringify(received),/only-this-company|notes|record_version|subject/);
  assert.ok(!JSON.stringify(received).includes(version));
  revise=()=>ok(call(entry,update(record,'withdraw')));
  const outdated=await ok(send(),409);
  assert.equal(outdated.notSent,false);assert.doesNotMatch(JSON.stringify(outdated),/模型回答占位/);
  assert.equal((await ok(send(),409)).notSent,true);
  assert.equal(received.length,3);
  revise=()=>edit(1,{...row,visibility:'private'});
  notes.pop();
  assert.equal((await ok(send(),409)).notSent,false);
  assert.equal((await ok(send({...guard,version:(await ok(call())).version}),409)).notSent,true);
  assert.equal(received.length,4);
});
test('project memory records do not change a demand revision or invalidate a pending agent suggestion',async t=>{
  const {call,version,add,sql}=await setup(t);
  const suggestion=await ok(call('/api/agent/v1/suggestions',{schemaVersion:1,target:{demandId:'1'},action:'schedule.update',
    evidenceType:'plan',eventId:'mock',values:{planStart:'2026-12-22',planEnd:'2026-12-24'}}),201);
  const before=await ok(call('/api/workspace'));
  const body=add('one',{doc:{id:'plan',version:1}});
  const saved=await ok(call(entry,body));
  assert.equal(saved.item.author,'rex');assert.equal(saved.item.mine,true);assert.equal(saved.item.demandVersion,version);
  assert.equal(saved.item.segment,null);assert.equal(saved.replayed,false);
  assert.equal((await ok(call(entry,body))).replayed,true);
  await ok(call(entry,{...body,text:'与上次不同'}),409);
  const audit=sql("SELECT * FROM audit_events WHERE action='project.memory'");
  assert.equal(audit.length,1);assert.doesNotMatch(JSON.stringify(audit),/样本偏小|策略 B|plan/);
  const after=await ok(call('/api/workspace'));
  assert.equal(before.revision,after.revision);assert.deepEqual(before.records,after.records);
  assert.equal(after.access.demandVersions['1'],version);
  assert.equal((await ok(call('/api/agent/v1/suggestions?view=pending&demandId=1'))).items[0].status,'pending');
  await ok(call('/api/agent/v1/suggestions/'+suggestion.id+'/decision',{version:1,decision:'approve'}));
  assert.equal((await ok(call())).items[0].text,body.text);
  await ok(call(entry,add('stale')),409);
});
test('verified hypothesis can be reopened and corrected, conflicting revisions and stale document links are rejected',async t=>{
  const {call,add,update}=await setup(t);
  const n=(await ok(call(entry,add('idea')))).item;
  const verify=update(n,'verify',{state:'refuted',result:'按版位核对后未获支持',doc:{id:'plan',version:1}});
  await ok(call(entry,{...verify,doc:{id:'plan',version:2}}),409);
  const v2=(await ok(call(entry,verify))).item;
  assert.equal(v2.state,'refuted');assert.equal(v2.verificationDoc.id,'plan');
  assert.equal((await ok(call())).heads.length,0);
  await ok(call(entry,update(n,'withdraw')),409);
  const v3=(await ok(call(entry,update(v2,'reopen')))).item;
  assert.equal(v3.result,'');assert.equal(v3.verificationDoc,null);
  const patch=update(v3,'correct',{text:'卡在数据核对',kind:'blocker'});
  const responses=await Promise.all([call(entry,patch),call(entry,{...patch,eventId:'alternative'})]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
  const current=(await ok(call())).items[0];assert.equal(current.version,4);
  await ok(call(entry,update(current,'verify',{state:'supported'})),409);
  const resolved=(await ok(call(entry,update(current,'verify',{state:'resolved'})))).item;
  await ok(call(entry,update(resolved,'withdraw')));
  assert.deepEqual((await ok(call())).items,[]);
  assert.equal((await ok(call(entry+'&withdrawn=1'))).items[0].state,'withdrawn');
  const history=await ok(call(entry+'&history=idea'));
  assert.deepEqual(history.items.map(r=>r.version),[6,5,4,3,2,1]);
  assert.equal(history.items.at(-1).text,n.text);assert.equal(history.items[4].result,verify.result);
  await ok(call(entry,update(history.items[0],'reopen')),409);
});
test('same project id across companies, member, service, archive, private-to-shared and deleted id reuse are isolated',async t=>{
  const {call,edit,version,add,update,grant}=await setup(t);
  await grant(0,admin,'system:admin');await grant(1,member,'system:member');
  await ok(call(entry,null,admin,'west'),403);await ok(call(entry,null,member),403);
  await ok(call(entry,add('unauthorized'),member),403);await ok(call(entry,null,{...root,kind:'service'}),403);
  const shared=(await ok(call(entry,add('shared')))).item;
  assert.equal((await ok(call(entry,null,admin))).items[0].mine,false);
  await ok(call(entry,update(shared,'withdraw'),admin),403);
  assert.deepEqual((await ok(call(entry,null,root,'west'))).items,[]);
  const west=await ok(call(entry,null,root,'west'));
  await ok(call(entry,add('shared',{demandVersion:west.version,text:'西区记录'}),root,'west'));
  await edit(1,{...row,visibility:'private'});
  await ok(call(entry,null,admin),404);await ok(call(entry,add('other'),admin),404);
  const privateVersion=(await ok(call())).version;
  assert.notEqual(version,privateVersion);
  await ok(call(entry,add('personal',{demandVersion:privateVersion,text:'仅私人内容'})));
  await edit(2,{...row,visibility:'workspace'});
  const visible=await ok(call(entry,null,admin));
  assert.equal(visible.items.length,1);assert.doesNotMatch(JSON.stringify(visible),/仅私人内容/);
  assert.deepEqual((await ok(call(entry+'&history=personal',null,admin))).items,[]);
  const blocked=await ok(call(entry+'&history=personal&revision=1',null,admin));
  assert.deepEqual(blocked.items,[]);assert.deepEqual(blocked.edition,{revision:1,latest:null,state:null});
  assert.equal((await ok(call())).items.length,2);
  await edit(3,{...row,archived:true});
  const archived=await ok(call());
  assert.equal(archived.archived,true);
  await ok(call(entry,add('blocked',{demandVersion:archived.version})),403);
  await edit(4,null);
  await ok(call(),404);
  await edit(5,row);
  assert.deepEqual((await ok(call())).items,[]);
  assert.deepEqual((await ok(call(entry+'&history=shared&revision=1'))).items,[]);
  assert.equal((await ok(call(entry,null,root,'west'))).items[0].text,'西区记录');
});
test('server checks profile authorization again at the transaction and keeps audit atomic',async t=>{
  const {db,sql,call,grant,add}=await setup(t);
  await grant(0,admin,'system:admin');
  const batch=db.batch.bind(db);let revoke=true;
  db.batch=statements=>{
    if(revoke&&statements.some(s=>s.sql.includes('INSERT INTO project_memory'))){
      revoke=false;batch([db.prepare("UPDATE company_access_configs SET revision=revision+1 WHERE company_id='default'")]);
    }
    return batch(statements);
  };
  await ok(call(entry,add('race'),admin),409);
  assert.equal(sql('SELECT * FROM project_memory').length,0);
  assert.equal(sql("SELECT * FROM audit_events WHERE action='project.memory'").length,0);
  batch([db.prepare("CREATE TRIGGER fail_test BEFORE INSERT ON audit_events WHEN NEW.action='project.memory' BEGIN SELECT RAISE(ABORT,'failed'); END;")]);
  await ok(call(entry,add('rollback')),503);
  assert.equal(sql('SELECT * FROM project_memory').length,0);
});
test('server rejects forged metadata, unexpected actions and invalid cursors, returns the latest open issue outside pagination',async t=>{
  const {call,add}=await setup(t);
  for(const bad of [{text:' '},{kind:'assistant'},{text:'x'.repeat(2001)},{op:'approve'},{source:'message'},
    {author:'someone'},{at:date},{verified:true},{segment:3},{eventId:'bad/path'},{doc:{id:'not-a-doc',version:1,body:'spoof'}}]){
    await ok(call(entry,add('bad',bad)),400);
  }
  for(const path of ['&kind=constructor','&limit=101','&before=-1','&history=abc!'])await ok(call(entry+path),400);
  await ok(call(entry,add('bad'),root,'default',{'sec-fetch-site':'cross-site'}),403);
  await ok(call(entry,add('bad'),root,'default',{'content-type':'text/plain'}),415);
  await ok(call(entry,add('first',{text:'先解决权限',kind:'blocker'})));
  for(let i=0;i<3;i++)await ok(call(entry,add('idea-'+i)));
  const page=await ok(call(entry+'&limit=2'));
  assert.equal(page.items.length,2);assert.equal(page.heads.find(h=>h.kind==='blocker').id,'first');
  assert.equal(page.heads.find(h=>h.kind==='hypothesis').count,3);
  const older=await ok(call(entry+'&before='+page.next));
  assert.deepEqual(older.items.map(n=>n.id),['idea-0','first']);
  assert.equal((await ok(call(entry+'&q='+encodeURIComponent('权限')))).items.length,1);
});
test('local interpretation keeps uncertainty, questions and historical evidence distinct',()=>{
  for(const [text,kind] of [
    ['怀疑是素材组合影响','hypothesis'],['目前卡在数据权限','blocker'],['已解决阻塞','progress'],['决定暂不放量','decision'],
    ['计划明天决定是否放量','progress'],['上次为什么换 SID','ask'],['还有哪些待验证？','ask'],['发生了什么？','ask']
  ])assert.equal(FlowMemory.classify(text),kind,text);
  const n={kind:'hypothesis',text:'可能是计划流量影响',state:'open',id:'1',version:1,author:'PM'};
  const stages=[{number:1,start:'2026-11-01',closed:'2026-12-02',switchReason:'仅换对照组'},
    {number:2,start:'2026-12-02',conclusion:'继续验证'}];
  const ctx={row:{...row,prdUrl:'https://example.invalid'},stages};
  ctx.records=FlowEvidence.gather({...ctx,notes:[n,{...n,id:'2',state:'withdrawn',text:'撤回内容'}],
    messages:[{id:'m',label:'如流',status:'pending',demandId:'1',text:'新提议 B3'},{id:'x',demandId:'2',text:'越界'}],docs:[doc]});
  const ask=q=>FlowEvidence.text(FlowEvidence.answer(q,ctx));
  assert.match(ask('上次为什么换组？'),/仅换对照组/);assert.doesNotMatch(ask('上次为什么换组？'),/B3/);
  assert.match(ask('有什么待验证？'),/可能是计划流量/);assert.doesNotMatch(ask('项目进度'),/撤回内容|越界/);
  assert.match(ask('如流有哪些待确认建议'),/B3/);
  assert.match(ask('方案里说了什么？'),/未读取正文/);
  assert.doesNotMatch(ask('为什么不放量？'),/继续验证|流量影响/);
  assert.match(ask('实验结论'),/继续验证/);
});
test('assistant drafts retain provenance through edits and cannot forge custom metadata',()=>{
  const saved=ProjectDocs.put([],{...doc,version:0,assistant:'company'},date);
  const next=ProjectDocs.put(saved,{...doc,title:'已复核'},date);
  assert.equal(next[0].assistant,'company');assert.equal(next[0].previous.assistant,'company');
  assert.throws(()=>ProjectDocs.validate([{...doc,assistant:'approved'}]));
});

test('status cues are contextual suggestions only and never infer completion from a tentative message',()=>{
  const tip=(text,current='实验中')=>FlowMemory.statusHint({text,kind:'progress',state:'open'},current);
  assert.equal(tip('项目已暂停'),'暂停');
  assert.equal(tip('项目已暂停','暂停'),'');
  assert.equal(tip('需求已经结束'),'已结束');
  assert.equal(tip('研发已开始开发','待排期'),'开发中');
  assert.equal(tip('今天开始实验','开发中'),'实验中');
  for(const text of ['建议项目暂停','是否项目已暂停？','可能项目已暂停','如果项目暂停','项目暂停了又恢复','项目已暂停，需求已结束','项目已暂停吗'])assert.equal(tip(text),'',text);
  assert.equal(FlowMemory.statusHint({text:'项目已暂停',kind:'hypothesis',state:'open'},'开发中'),'');
});
test('project context warns on segment or document drift and cites only historical projects with shared attributes',()=>{
  const n={segment:1,doc:{id:'plan',version:1}};
  assert.deepEqual(FlowMemory.review(n,[doc],1),[]);
  assert.deepEqual(FlowMemory.review(n,[{...doc,version:2}],2),['已切至第 2 段','文档 v1 已更新至 v2']);
  assert.deepEqual(FlowMemory.review(n,[],1),['原文档不可用']);
  const active={...row,placements:['推荐'],metric:'消耗'};
  const other=(id,overrides={})=>({row:{...active,state:'已结束',id,...overrides},stages:[{number:1,conclusion:'结论'+id}]});
  const list=[other(1),other(2,{visibility:'private'}),other(3,{placements:['其他'],metric:'CTR'}),other(4)];
  const result=FlowEvidence.analogous(active,list);
  assert.equal(result.length,1);assert.equal(result[0].source.id,4);
  assert.match(result[0].text,/相同版位 推荐.*\n第 1 段.*结论4/);
  assert.equal(FlowEvidence.analogous({...active,visibility:'private'},list).length,0);
});

test('batch directory summaries show open blockers only, scope by workspace, filter private data and avoid full notes',async t=>{
  const {call,grant,add,edit,update}=await setup(t);
  await grant(0,admin,'system:admin');
  const path='/api/project-memory?view=signals&ids=1,2';
  const blocked=(await ok(call(entry,add('b',{kind:'blocker',text:'卡在权限'})))).item;
  await ok(call(entry,add('a',{kind:'hypothesis',text:'只允许显示计数'})));
  await ok(call(entry,add('d',{kind:'decision',text:'不应返回额外决定'})));
  const result=await ok(call(path,null,admin));
  assert.deepEqual(result.items.find(i=>i.kind==='blocker'),{demand:1,kind:'blocker',count:1,sample:'卡在权限'});
  assert.doesNotMatch(JSON.stringify(result),/只允许|额外决定|rex/);
  assert.deepEqual((await ok(call(path,null,root,'west'))).items,[]);
  await ok(call(path,null,member),403);
  await ok(call(path+',-1'),400);
  await ok(call(path+',1'.repeat(49)),400);
  await ok(call(entry,update(blocked,'verify',{state:'resolved'})));
  assert.equal((await ok(call(path))).items.length,1);
  await edit(1,{...row,visibility:'private'});
  assert.deepEqual((await ok(call(path,null,admin))).items,[]);
  assert.equal((await ok(call(path))).items.length,1);
});

test('opt-in activity links to the latest retained edition, without any decision text, quotes or author identifiers',async t=>{
  const {call,version,grant,add,update}=await setup(t);
  const path='/api/project-memory?view=signals&ids=1,2',url=path+'&activity=1';
  await grant(0,admin,'system:admin');
  const note=(await ok(call(entry,add('first',{kind:'decision',text:'决定先核实'})))).item;
  const later=(await ok(call(entry,add('second',{kind:'progress',text:'第一批结果'})))).item;
  const edited=(await ok(call(entry,update(note,'correct',{kind:'decision',text:'更正先核实两批'})))).item;
  assert.deepEqual(await ok(call(path)),{items:[]});
  const result=await ok(call(url,null,admin));
  assert.deepEqual(result,{items:[],activity:[{demand:1,version,personal:false,
    note:{id:'first',version:2,at:edited.at,kind:'decision',op:'correct',state:'open'}}]});
  assert.doesNotMatch(JSON.stringify(result),/核实|第一批|rex|plan|seq/);
  await ok(call(entry,update(edited,'withdraw')));
  assert.deepEqual((await ok(call(url))).activity[0].note,FlowMemory.pointer(later));
  assert.equal((await ok(call(url,null,root,'west'))).activity[0].note,null);
  await ok(call(url,null,member),403);
  for(const suffix of ['&q=xx','&activity=1','&version=1','&view=signals','&ids=1'])await ok(call(url+suffix),400);
  for(const invalid of [entry+'&activity=1',url.replace('ids=1,2','ids=1,1'),url.replace('activity=1','activity=0'),
    url.replace('signals','attention'),url.replace('1,2',Array.from({length:51},(_,i)=>i+1).join(','))])await ok(call(invalid),400);
  await ok(call(entry,update(later,'withdraw')));
  assert.deepEqual((await ok(call(url))).activity,[{demand:1,version,personal:false,note:null}]);
});

test('activity batch never revives a different audience or a deleted and re-created project',async t=>{
  const {call,version,add,edit,grant}=await setup(t);
  const path='/api/project-memory?view=signals&activity=1&ids=1,2';
  await grant(0,admin,'system:admin');
  const shared=(await ok(call(entry,add('common',{kind:'blocker',text:'等待排期'})))).item;
  await edit(1,{...row,visibility:'private'});
  assert.deepEqual(await ok(call(path,null,admin)),{items:[],activity:[]});
  const mine=(await ok(call())).version;
  assert.notEqual(mine,version);
  assert.deepEqual(await ok(call(path)),{items:[],activity:[{demand:1,version:mine,personal:true,note:null}]});
  await ok(call(entry,add('secret',{kind:'blocker',text:'私有阻塞',demandVersion:mine})));
  await ok(call(entry,add('other',{kind:'hypothesis',text:'推断正文不发',demandVersion:mine})));
  const privateList=await ok(call(path));
  assert.equal(privateList.items.length,2);assert.equal(privateList.activity.length,1);
  assert.equal(privateList.activity[0].note.id,'other');
  assert.doesNotMatch(JSON.stringify(privateList),/推断正文|等待排期|rex/);
  await edit(2,{...row,visibility:'workspace'});
  const visible=await ok(call(path));
  assert.deepEqual(visible.items,[{demand:1,kind:'blocker',count:1,sample:'等待排期'}]);
  assert.deepEqual(visible.activity[0].note,FlowMemory.pointer(shared));
  assert.deepEqual(await ok(call(path,null,admin)),visible);
  await edit(3,null);await edit(4,row);
  assert.equal((await ok(call(path))).activity[0].note,null);
});
test('overview selects activity and counts for the current audience before paging while history remains accessible',async t=>{
  const {call,grant,edit,add,update}=await setup(t);
  await grant(0,admin,'system:admin');
  const path=entry+'&view=overview&limit=1';
  await ok(call(entry,add('shared',{kind:'decision',text:'一起查验口径'})));
  await edit(1,{...row,visibility:'private'});
  const empty=await ok(call(path));assert.equal(empty.cutoff,0);
  assert.deepEqual(empty.heads,[]);assert.deepEqual(empty.items,[]);
  await ok(call(path,null,admin),404);
  const personal=(await ok(call(entry,add('mine',{kind:'decision',text:'私人决定',demandVersion:empty.version})))).item;
  const privatePage=await ok(call(path));
  assert.equal(privatePage.items[0].id,'mine');assert.equal(privatePage.heads[0].count,1);
  assert.doesNotMatch(JSON.stringify(privatePage),/一起查验/);
  await edit(2,{...row,visibility:'workspace'});
  const again=await ok(call(path));
  assert.equal(again.items[0].id,'shared');assert.equal(again.heads[0].count,1);
  assert.equal(again.next,null);assert.ok(again.cutoff<personal.seq);
  assert.doesNotMatch(JSON.stringify(again),/私人决定/);
  assert.equal((await ok(call())).items[0].id,'mine');
  await ok(call(entry,update(again.items[0],'withdraw',{demandVersion:again.version})));
  const after=await ok(call(path));assert.deepEqual(after.items,[]);assert.ok(after.cutoff>again.cutoff);
  for(const extra of ['&q=test','&before=8','&history=shared','&shared=1','&view=overview','&withdrawn=1','&limit=3',
    '&view=signals','&export=1'])await ok(call(path+extra),400);
  await ok(call(path,add('not-written')),400);
});

test('overview date windows apply before paging, never reviving superseded or withdrawn entries',async t=>{
  const {call,sql,add,update}=await setup(t);
  const put=async(key,at)=>{
    const note=(await ok(call(entry,add(key,{kind:'decision',text:'保存日期 '+key})))).item;
    sql("UPDATE project_memory SET at=?,payload=json_set(payload,'$.at',?) WHERE company='default' AND thread=?",at,at,key);
    return note;
  };
  await put('earlier','2024-02-28T15:59:59.999Z');
  await put('start','2024-02-28T16:00:00.000Z');
  const edited=await put('edited','2024-02-29T01:00:00.000Z');
  const gone=await put('gone','2024-02-29T02:00:00.000Z');
  await put('end','2024-02-29T15:59:59.999Z');
  await put('later','2024-02-29T16:00:00.000Z');
  await ok(call(entry,update(edited,'correct',{kind:'progress',text:'其他日期更新'})));
  await ok(call(entry,update(gone,'withdraw')));
  for(let i=0;i<101;i++)await ok(call(entry,add('newer-'+i)));
  const path=entry+'&view=overview',day='2024-02-29',valid=path+'&from='+day+'&through='+day;
  const result=await ok(call(valid+'&limit=100'));
  assert.deepEqual(result.items.map(n=>n.id),['end','start']);
  assert.equal(result.from,day);assert.equal(result.through,day);
  assert.equal(result.next,null);assert.deepEqual(result.heads,[]);
  assert.equal(result.cutoff,(await ok(call(path))).cutoff);
  const partial=await ok(call(valid+'&limit=1'));
  assert.deepEqual(partial.items.map(n=>n.id),['end']);assert.ok(partial.next);
  const rest=await ok(call(valid+'&limit=1&skip='+partial.next));
  assert.deepEqual(rest.items.map(n=>n.id),['start']);assert.equal(rest.next,null);
  assert.equal(rest.skip,1);assert.equal(rest.cutoff,result.cutoff);
  await put('late-input','2024-02-28T16:00:00.000Z');
  const later=await ok(call(valid+'&limit=1&skip=1'));
  assert.deepEqual(later.items.map(n=>n.id),['late-input']);
  assert.ok(later.cutoff>result.cutoff);assert.equal(later.next,2);
  assert.deepEqual((await ok(call(valid+'&skip=2'))).items.map(n=>n.id),['start']);
  for(const bad of [valid+'&skip=-1',valid+'&skip=1&skip=1',valid+'&skip=1.2',valid+'&skip=1000000',path+'&skip=2'])
    await ok(call(bad),400);
  assert.deepEqual((await ok(call(valid,null,root,'west'))).items,[]);
  for(const bad of [valid+'&from='+day,valid+'&before=3',entry+'&from='+day+'&through='+day,path+'&from='+day,
    path+'&through='+day,path+'&from=2024-02-31&through=2024-03-05',path+'&from=2024-02-29&through=2024-02-28',
    path+'&from=2024-12-01&through=2025-01-01',valid+'&withdrawn=1',valid+'&shared=1'])
    await ok(call(bad),400);
  assert.equal(FlowMemory.savedRange('2024-12-01','2024-12-31').until,'2024-12-31T16:00:00.000Z');
});

test('a generated project brief links back to scoped application routes only',()=>{
  assert.match(ProjectDocs.markdown('[手记 v2](#projects/1001/memory/id-1)'),/href="#projects\/1001\/memory\/id-1"/);
  for(const url of ['javascript:1','//host.invalid','/#projects/1/overview','#projects/1/memory/xx?company=other','#projects/1/settings']){
    assert.doesNotMatch(ProjectDocs.markdown('[引用]('+url+')'),/<a /);
  }
});
test('an existing experiment decision keeps its own rationale even without any hand-written notes',()=>{
  const stages=[{number:1,experimentDecisions:[{outcome:'暂不放量',reason:'需要核对分组覆盖',at:date}]}];
  const records=FlowEvidence.gather({row,stages});
  const answer=FlowEvidence.answer('为什么暂不放量？',{row,records,stages});
  assert.match(FlowEvidence.text(answer),/需要核对分组覆盖/);
  assert.equal(answer.lines[0].source.segment,1);
});

test('attention batches honor visibility and owner, omit irrelevant text, retain revision and cap each kind',async t=>{
  const {call,grant,add,edit,version}=await setup(t);
  const path='/api/project-memory?view=attention&ids=1,1001';
  await grant(0,admin,'system:admin');
  await grant(1,member,'system:member');
  await ok(call(entry,add('one',{kind:'progress',text:'项目已暂停'})));
  await ok(call(entry,add('idea',{text:'内部未确认的想法'})));
  await ok(call(entry,add('other',{kind:'decision',text:'决定观察一轮'})));
  for(let i=0;i<10;i++)await ok(call(entry,add('b'+i,{kind:'blocker',text:'阻塞 '+i+'。'+'甲'.repeat(150)+'不回传长文本'})));
  const result=await ok(call(path));
  assert.equal(result.projects.length,1);
  const batch=result.projects[0];
  assert.equal(batch.version,version);
  assert.equal(batch.limited,true);
  assert.equal(batch.items.filter(n=>n.kind==='blocker').length,8);
  assert.equal(batch.items.find(n=>n.id==='one').hint,'暂停');
  assert.doesNotMatch(JSON.stringify(result),/决定观察|不回传长文本|rex/);
  const another=await ok(call(path,null,admin));
  assert.doesNotMatch(JSON.stringify(another),/想法|暂停|观察|rex|甲.*不回传/);
  assert.ok(another.projects[0].items.every(n=>!n.mine&&n.kind==='blocker'));
  assert.deepEqual((await ok(call(path,null,root,'west'))).projects[0].items,[]);
  await ok(call(path,null,member),403);
  await ok(call(path,null,{...root,kind:'service'}),403);
  await ok(call(path+',bad'),400);
  await ok(call('/api/project-memory?view=attention&ids='+Array(51).fill(1).join(',')),400);
  await ok(call(path,{op:'add'}),400);
  const before=await ok(call('/api/workspace'));
  await edit(before.revision,{...row,visibility:'private'});
  assert.deepEqual((await ok(call(path,null,admin))).projects,[]);
  const current=(await ok(call(entry))).version;
  await ok(call(entry,add('private',{kind:'blocker',text:'私人阻塞',demandVersion:current})));
  const privateData=await ok(call('/api/workspace'));
  await edit(privateData.revision,row);
  assert.doesNotMatch(JSON.stringify(await ok(call(path,null,admin))),/私人阻塞/);
});
test('status attention spans ordinary progress without returning that history, follows explicit recovery, and rechecks the latest revision',async t=>{
  const {call,grant,add,update}=await setup(t);
  const path='/api/project-memory?view=attention&ids=1';
  const read=async who=>(await ok(call(path,null,who))).projects[0];
  await grant(0,admin,'system:admin');
  const pause=(await ok(call(entry,add('hold',{kind:'progress',text:'项目已暂停'})))).item;
  for(let i=0;i<45;i++)await ok(call(entry,add('daily'+i,{kind:'progress',text:'不要回传的日常会议 '+i})));
  const before=await read();
  assert.equal(before.limited,false);
  assert.deepEqual(before.items.map(n=>n.hint),['暂停']);
  assert.doesNotMatch(JSON.stringify(before),/不要回传/);
  assert.deepEqual((await read(admin)).items,[]);
  const recovery=(await ok(call(entry,add('back',{kind:'decision',text:'项目已恢复'})))).item;
  assert.deepEqual((await read()).items,[]);
  await ok(call(entry,update(recovery,'correct',{kind:'progress',text:'素材回传已恢复'})));
  assert.deepEqual((await read()).items.map(n=>n.hint),['暂停']);
  await ok(call(entry,update(pause,'withdraw')));
  assert.deepEqual((await read()).items,[]);
  await ok(call(entry,add('start',{kind:'progress',text:'研发已开工'})));
  assert.deepEqual((await read()).items.map(n=>n.hint),['开发中']);
});

const comparePath='/api/project-memory?id=2&view=lessons&ids=1';
const anchor={...row,id:2,title:'当前项目'};
const addAnchor=call=>ok(call('/api/workspace',{revision:1,changes:[{...change(anchor),k:'2'}]}));
test('cross-project evidence includes both review directions and keeps the question, answer and source separate',async t=>{
  const {call,add,version,grant,update}=await setup(t);
  await grant(0,admin,'system:admin');await grant(1,member,'system:member');
  await addAnchor(call);
  const before=await ok(call('/api/workspace'));
  const put=async (event,kind,text)=>(await ok(call(entry,add(event,{kind,text})))).item;
  await put('a','hypothesis','未验证的想法');
  await put('b','blocker','未解决的阻塞');
  await put('c','progress','随手写的进展');
  const note=await put('d','decision','不再采用的决定');
  await ok(call(entry,update(note,'withdraw')));
  const reopen=await put('e','blocker','刚刚重开的阻塞');
  const resolved=(await ok(call(entry,update(reopen,'verify',{state:'resolved'})))).item;
  await ok(call(entry,update(resolved,'reopen')));
  for(const id of ['refuted','supported','resolved']){
    const n=await put(id,id==='resolved'?'blocker':'hypothesis','之前的问题 '+id);
    await ok(call(entry,update(n,'verify',{state:id,result:'已经核对 '+id})));
  }
  for(let i=0;i<4;i++)await put('decision'+i,'decision','人工决定 '+i+'。'+'样本'.repeat(150));
  const data=await ok(call(comparePath,null,admin)),project=data.projects[0];
  assert.equal(data.version,(await ok(call('/api/project-memory?id=2'))).version);
  assert.equal(project.version,version);assert.equal(project.demand,1);
  assert.equal(project.limited,true);
  assert.deepEqual(project.items.map(c=>c.state),['open','open','resolved','supported','refuted']);
  assert.equal(project.items.at(-1).result,'已经核对 refuted');
  assert.match(project.items[0].text,/人工决定 3.*…$/);
  assert.doesNotMatch(JSON.stringify(data),/作者|rex|人工决定 [01]|随手写的|未解决的|未验证的|不再采用|刚刚重开|command_hash|eventId|projectDocs/);
  await ok(call(comparePath,null,member),403);
  for(const suffix of [',1',',2',',0','-1',Array.from({length:16},(_,i)=>','+(i+3)).join('')])
    await ok(call(comparePath+suffix),400);
  await ok(call(comparePath,add('bad')),400);
  await ok(call(comparePath.replace('id=2&','')),400);
  assert.deepEqual(await ok(call('/api/workspace')),before);
});
test('lessons check both projects, both visibility transitions and the company on every read',async t=>{
  const {call,grant,add,edit}=await setup(t);
  await grant(0,admin,'system:admin');
  await addAnchor(call);
  await ok(call('/api/workspace',{revision:1,changes:[{...change(anchor),k:'2'}]},root,'west'));
  await ok(call(entry,add('shared',{kind:'decision',text:'原来的共享决定'})));
  assert.deepEqual((await ok(call(comparePath,null,root,'west'))).projects[0].items,[]);
  await edit(2,{...row,visibility:'private'});
  for(const viewer of [root,admin])assert.deepEqual((await ok(call(comparePath,null,viewer))).projects,[]);
  const {version}=await ok(call());
  await ok(call(entry,add('hidden',{kind:'decision',text:'仅自己可见的想法',demandVersion:version})));
  await edit(3,{...row,visibility:'workspace'});
  for(const viewer of [root,admin]){
    const r=await ok(call(comparePath,null,viewer));
    assert.deepEqual(r.projects[0].items.map(x=>x.text),['原来的共享决定']);
  }
  await ok(call('/api/workspace',{revision:4,changes:[{...change({...anchor,visibility:'private'}),k:'2'}]}));
  for(const viewer of [root,admin])await ok(call(comparePath,null,viewer),404);
});

test('memory citations pin a single revision and carry only the later disposition, never a substitute text',async t=>{
  const {call,add,update,grant}=await setup(t);
  await grant(0,admin,'system:admin');
  const base=entry+'&history=check';
  const first=(await ok(call(entry,add('check')))).item;
  const changed=(await ok(call(entry,update(first,'correct',{kind:'hypothesis',text:'最近一次的替换文案'})))).item;
  const read=await ok(call(base+'&revision=1',null,admin));
  assert.deepEqual(read.items.map(x=>[x.version,x.text,x.mine]),[[1,first.text,false]]);
  assert.deepEqual(read.edition,{revision:1,latest:2,state:'open'});
  assert.equal(read.next,null);assert.doesNotMatch(JSON.stringify(read),/替换文案/);
  assert.deepEqual((await ok(call(base+'&revision=7'))).items,[]);
  assert.deepEqual((await ok(call(base+'&revision=1',null,root,'west'))).items,[]);
  await ok(call(entry,update(changed,'withdraw')));
  const old=await ok(call(base+'&revision=2'));
  assert.equal(old.items[0].text,changed.text);assert.equal(old.items[0].mine,true);
  assert.deepEqual(old.edition,{revision:2,latest:3,state:'withdrawn'});
  assert.equal((await ok(call(base+'&revision=3'))).items[0].state,'withdrawn');
  assert.deepEqual((await ok(call())).items,[]);
  for(const s of ['','1.1','1&before=20','1&view=extracts&document=plan','1&kind=idea','1&revision=2',
    '1&history=other','0','01','-1','9007199254740992'])await ok(call(base+'&revision='+s),400);
  await ok(call(entry+'&revision=1'),400);
  await ok(call(base+'&revision=1',add('other')),400);
  const rendered=globalThis.ProjectDocs.markdown('[手记](#projects/1/memory/check/v2) [错误](#projects/1/memory/check/v0) [多余](#projects/1/memory/check/v2?x)');
  assert.match(rendered,/href="#projects\/1\/memory\/check\/v2"/);assert.equal(rendered.split('<a ').length,2);
});

test('the open or resolved memory state is selected before pagination and never exposes superseded or withdrawn versions',async t=>{
  const {call,add,update}=await setup(t);
  const put=async (id,kind='blocker')=>(await ok(call(entry,add(id,{kind,text:id})))).item;
  const earliest=await put('first'),second=await put('other'),claim=await put('guess','hypothesis');
  await ok(call(entry,update(claim,'verify',{state:'refuted',result:'暂不支持'})));
  const fixed=(await ok(call(entry,update(second,'verify',{state:'resolved',result:'已经修复',via:'chat'})))).item;
  const latest=await put('late');
  const get=async (tail,kind='blocker')=>ok(call(entry+'&kind='+kind+'&state='+tail));
  const page=await get('open&limit=1');
  assert.equal(page.items[0].id,latest.id);assert.equal(page.next,latest.seq);
  assert.deepEqual((await get('open&limit=1&before='+page.next)).items.map(n=>n.id),[earliest.id]);
  assert.deepEqual((await get('resolved')).items.map(n=>n.id),[fixed.id]);
  assert.equal((await get('resolved')).items[0].verificationVia,'chat');
  assert.deepEqual((await get('refuted','hypothesis')).items.map(n=>n.id),[claim.id]);
  assert.deepEqual((await get('reviewed','hypothesis')).items.map(n=>n.id),[claim.id]);
  assert.equal((await get('reviewed&segment=1','hypothesis')).items.length,0);
  assert.equal((await get('open','hypothesis')).items.length,0);
  await ok(call(entry,update(fixed,'withdraw')));
  assert.equal((await get('resolved')).items.length,0);
  for(const s of ['&state=open','&kind=blocker&state=refuted','&kind=hypothesis&state=resolved','&kind=blocker&state=withdrawn',
    '&kind=blocker&state=open&state=resolved','&kind=blocker&state=open&withdrawn=1','&kind=blocker&state=open&history=first',
    '&kind=blocker&state=open&view=attention&ids=1'])await ok(call(entry+s),400);
  await ok(call(entry+'&kind=blocker&state=open',add('invalid')),400);
  await ok(call(entry+'&kind=blocker&state=open',undefined,member),403);
  assert.equal((await ok(call(entry+'&kind=blocker&state=open',undefined,root,'west'))).items.length,0);
});

test('scoped review search selects current outcomes and segment before the page limit',async t=>{
  const {call,add,update,edit}=await setup(t);
  const a={...row,sid:'example-a',sidStart:'2026-12-01'};
  await edit(1,a);
  const submit=async body=>(await ok(call(entry,{...body,demandVersion:(await ok(call())).version}))).item;
  async function verify(id,state){
    const n=await submit(add(id));
    return submit(update(n,'verify',{state,result:'已核对'}));
  }
  const first=await verify('base','refuted'),second=await verify('later','supported');
  await edit(2,{...a,sid:'example-b',sidStart:'2026-12-09',segmentHistory:[{number:1,start:'2026-12-01',closed:'2026-12-09',sid:'example-a'}]});
  const next=await verify('other','supported');
  const filter=entry+'&kind=hypothesis&state=reviewed&segment=';
  const page=await ok(call(filter+'1&limit=1'));
  assert.deepEqual(page.items.map(n=>n.id),[second.id]);
  assert.deepEqual((await ok(call(filter+'1&limit=1&before='+page.next))).items.map(n=>n.id),[first.id]);
  assert.deepEqual((await ok(call(filter+'2'))).items.map(n=>n.id),[next.id]);
  await submit(update(first,'reopen'));await submit(update(second,'withdraw'));
  assert.equal((await ok(call(filter+'1'))).items.length,0);
  assert.equal((await ok(call(filter+'2',null,root,'west'))).items.length,0);
  await ok(call(filter+'2',null,member),403);
  for(const s of ['','0','-1','1.5','01','1&segment=2','2&view=story','2&withdrawn=1','2&history=base',
    '9007199254740992'])await ok(call(filter+s),400);
  assert.deepEqual((await ok(call(entry+'&segment=2'))).items.map(n=>n.id),[next.id]);
  assert.equal((await ok(call(entry+'&kind=decision&segment=1'))).items.length,0);
  for(const s of ['&kind=blocker&state=reviewed','&kind=bogus&segment=1','&kind=&segment=1'])await ok(call(entry+s),400);
  await ok(call(entry+'&kind=blocker&segment=1',add('invalid')),400);
});

test('filtered exports have one visible project watermark even on the final empty page, and never include withdrawals or other companies',async t=>{
  const {call,add,update,version}=await setup(t);
  const exportUrl=entry+'&export=1&kind=hypothesis&state=reviewed&limit=1';
  assert.equal((await ok(call(exportUrl))).cutoff,0);
  const review=async (id,state)=>{
    const n=(await ok(call(entry,add(id)))).item;
    return (await ok(call(entry,update(n,'verify',{state,result:id+' 已核对'})))).item;
  };
  const old=await review('older','refuted'),last=await review('newer','supported');
  const first=await ok(call(exportUrl));
  assert.deepEqual(first.items.map(n=>n.id),[last.id]);assert.equal(first.cutoff,last.seq);
  assert.deepEqual(first.heads,[]);
  const cursor=exportUrl+'&before='+first.next;
  const other=await ok(call(entry,undefined,root,'west'));
  await ok(call(entry,add('elsewhere',{demandVersion:other.version}),root,'west'));
  const second=await ok(call(cursor));
  assert.equal(second.cutoff,first.cutoff);
  assert.deepEqual(second.items.map(n=>n.id),[old.id]);
  assert.deepEqual((await ok(call(exportUrl+'&q=older'))).items.map(n=>n.id),[old.id]);
  const gone=(await ok(call(entry,update(old,'withdraw')))).item;
  const empty=await ok(call(cursor));
  assert.equal(empty.version,version);assert.equal(empty.cutoff,gone.seq);
  assert.deepEqual(empty.items,[]);assert.equal(empty.next,null);
  assert.doesNotMatch(JSON.stringify(empty),/older|elsewhere/);
  assert.equal((await ok(call(entry))).cutoff,undefined);
  for(const tail of ['0','1&view=story','1&withdrawn=1','1&history=newer','1&export=1','1&q=A&q=B',
    '1&kind=blocker&kind=hypothesis'])await ok(call(entry+'&export='+tail),400);
  await ok(call(entry+'&export=1',add('invalid')),400);await ok(call(exportUrl,null,member),403);
});

test('superseding a decision moves its scope without inheriting the prior source, only the history projection returns superseded editions',async t=>{
  const {call,grant,edit,update,sql}=await setup(t);
  await grant(0,admin,'system:admin');await grant(1,member,'system:member');
  const a={...row,sidStart:'2026-12-01',sid:'example-a'};
  await edit(1,a);
  const current=await ok(call());
  const prior=(await ok(call(entry,{op:'add',eventId:'plan-first',text:'暂不放量，等转化回传',via:'chat',kind:'decision',
    demandVersion:current.version}))).item;
  const b={...a,sidStart:'2026-12-09',sid:'example-b',segmentHistory:[{number:1,start:'2026-12-01',closed:'2026-12-09',sid:'example-a'}]};
  await edit(2,b);
  await ok(call('/api/workspace',{revision:3,changes:[{c:'demands',k:'2',v:{...row,id:2,title:'另一个项目'}}]}));
  const before=await ok(call('/api/workspace'));
  const demandVersion=(await ok(call())).version;
  const text='保持对照组，继续观察三个完整日',reason='补齐版位后两组都有配对数据';
  const replace=update(prior,'supersede',{text,reason,demandVersion});
  await ok(call(entry,replace,admin),403);
  await ok(call(entry,replace,member),403);
  await ok(call(entry,{...replace,baseVersion:2}),409);
  await ok(call(entry,{...replace,text:prior.text+'。'}),422);
  await ok(call(entry,{...replace,demandVersion:prior.demandVersion}),409);
  await ok(call(entry,{...replace,doc:{id:'plan',version:9}}),409);
  for(const extra of [{kind:'progress'},{via:'message'},{via:'chat',doc:{id:'doc1',version:1}},{previousDecision:prior},{segment:1},{text:' '},{reason:42}])
    await ok(call(entry,{...replace,...extra}),400);
  const [one,two]=await Promise.all([ok(call(entry,replace)),ok(call(entry,replace))]);
  assert.notEqual(one.replayed,two.replayed);
  const next=one.item;
  assert.equal(next.kind,'decision');assert.equal(next.version,2);
  assert.equal(next.segment,2);assert.equal(next.recordedSegment,2);
  assert.equal(next.via,undefined);assert.equal(next.origin,undefined);
  assert.equal(next.reason,reason);assert.equal(next.decisionAt,next.at);
  assert.deepEqual(next.previousDecision,{version:1,segment:1});
  await ok(call(entry,{...replace,eventId:'another',text:'此前的编辑窗口'}),409);
  const lessons=(await ok(call(comparePath))).projects[0].items;
  assert.equal(lessons.length,1);assert.equal(lessons[0].text,text);assert.equal(lessons[0].reason,reason);
  const written=await ok(call());
  assert.equal(written.items.length,1);assert.equal(written.heads[0].text,text);
  assert.doesNotMatch(JSON.stringify(written),/暂不放量|回传/);
  assert.equal((await ok(call(entry+'&q=配对数据'))).items[0].id,next.id);
  const story=entry+'&view=story';
  const timeline=await ok(call(story+'&limit=1'));
  assert.equal(timeline.items[0].text,text);assert.equal(timeline.items[0].replacedBy,undefined);
  const older=await ok(call(story+'&limit=1&before='+timeline.next));
  assert.equal(older.items.length,1);assert.equal(older.items[0].text,prior.text);
  assert.equal(older.items[0].replacedBy,2);assert.equal(older.items[0].via,'chat');
  assert.deepEqual((await ok(call(story,null,root,'west'))).items,[]);
  for(const param of ['history=plan-first','withdrawn=1','kind=decision','q=流量','view=extracts'])
    await ok(call(story+'&'+param),400);
  const badType=update(next,'correct',{demandVersion,text,kind:'progress'});
  await ok(call(entry,badType),422);
  const corrected=(await ok(call(entry,{...badType,kind:'decision',text:'保持对照组，继续观察三天'}))).item;
  assert.equal(corrected.decisionAt,next.decisionAt);assert.equal(corrected.reason,reason);
  const newest=(await ok(call(entry,update(corrected,'supersede',{demandVersion,text:'继续观察五天',via:'chat'})))).item;
  assert.equal(newest.reason,'');assert.equal(newest.via,'chat');
  assert.deepEqual((await ok(call(story))).items.map(n=>[n.version,n.replacedBy]),[[4,undefined],[3,4],[1,2]]);
  const source=story+'&topic=decision&origin=chat&stage=around2&limit=1';
  const recent=await ok(call(source));
  assert.equal(recent.items[0].version,4);
  const early=await ok(call(source+'&before='+recent.next));
  assert.equal(early.next,null);
  assert.deepEqual(early.items.map(n=>[n.version,n.replacedBy,n.headVersion]),[[1,2,4]]);
  assert.deepEqual((await ok(call(story+'&topic=decision&stage=1'))).items.map(n=>n.version),[1]);
  assert.deepEqual((await ok(call(story+'&topic=decision&stage=2'))).items.map(n=>n.version),[4,3]);
  assert.deepEqual((await ok(call(source,null,root,'west'))).items,[]);
  for(const tail of ['topic=note','origin=agent','origin=document','stage=none','origin=message','stage=3'])
    assert.deepEqual((await ok(call(story+'&'+tail))).items,[]);
  for(const tail of ['topic=','topic=decision&topic=note','topic=progress','origin=raw','origin=chat&origin=message',
    'stage=around1','stage=1&stage=3','stage=','stage=01','stage=invalid','stage=-1','stage=1234567','origin=__proto__'])
    await ok(call(story+'&'+tail),400);
  for(const tail of ['topic=decision','origin=chat','stage=1'])await ok(call(entry+'&'+tail),400);
  assert.deepEqual((await ok(call())).items.map(n=>n.version),[4]);
  await ok(call(entry,update(newest,'withdraw',{demandVersion})));
  assert.deepEqual((await ok(call(story))).items,[]);
  assert.deepEqual((await ok(call(source))).items,[]);
  assert.deepEqual((await ok(call())).heads,[]);
  assert.deepEqual((await ok(call(comparePath))).projects[0].items,[]);
  assert.equal((await ok(call(entry+'&history=plan-first&revision=2'))).items[0].text,text);
  assert.deepEqual((await ok(call('/api/workspace'))).records,before.records);
  const logs=sql("SELECT detail FROM audit_events WHERE action='project.memory'");
  assert.equal(logs.length,5);assert.match(logs[1].detail,/更新决定/);
  assert.doesNotMatch(JSON.stringify(logs),/放量|观察|配对|回传/);
});

test('a non-decision cannot be superseded, nor can an editor fabricate a reason for another type',async t=>{
  const {call,add,update}=await setup(t);
  for(const kind of ['hypothesis','progress','blocker']){
    const n=(await ok(call(entry,add(kind,{kind})))).item;
    await ok(call(entry,update(n,'supersede',{text:'确认新结论'})),409);
    await ok(call(entry,update(n,'correct',{kind,text:'补充说明',reason:'伪造调整'})),400);
  }
});

test('a draft can recheck 30 visible versions in one read without a copy of notes or follow-up prose',async t=>{
  const {call,add,update,edit,grant,version}=await setup(t);
  await grant(0,admin,'system:admin');await grant(1,member,'system:member');
  const initial=(await ok(call(entry,add('original',{text:'手记内容不会在版本接口出现'})))).item;
  const prior=(await ok(call(entry,add('replacement',{text:'先复核数据',kind:'decision'})))).item;
  const v2=(await ok(call(entry,update(prior,'supersede',{text:'完成回收'})))).item;
  await ok(call(entry,update(v2,'correct',{kind:'decision',text:'先完成回收'})));
  const archived=(await ok(call(entry+'&view=story'))).items.find(n=>n.replacedBy);
  assert.equal(archived.version,1);assert.equal(archived.headVersion,3);
  const feedback={id:'qa-one',demandId:1,text:'内部跟进事项',owner:'',dueDate:'',meetingDate:'2026-12-04',
    meeting:'',status:'待跟进',createdAt:date,updatedAt:date,updates:[]};
  const save=(revision,v,company)=>ok(call('/api/workspace',{revision,changes:[{c:'feedback',k:v.id,v}]},root,company));
  await save(1,feedback);
  await save(1,{...feedback,status:'已处理'},'west');
  const path=entry+'&view=versions',request=path+'&threads=original,replacement,missing&feedback=qa-one,unknown';
  const before=await ok(call(request,null,admin));
  assert.equal(before.version,version);
  assert.deepEqual(before.items.sort((a,b)=>a.id.localeCompare(b.id)),
    [{id:'original',state:'open',version:1},{id:'replacement',state:'open',version:3}]);
  assert.deepEqual(before.feedback,[{id:'qa-one',status:'待跟进',updatedAt:date}]);
  assert.doesNotMatch(JSON.stringify(before),/内容|复核数据|内部跟进|成员|author|payload|origin":/);
  const other=await ok(call(request,null,root,'west'));
  assert.deepEqual(other.items,[]);
  assert.deepEqual(other.feedback,[{id:'qa-one',status:'已处理',updatedAt:date}]);
  const snapshot=await ok(call(path));
  assert.deepEqual(snapshot,{version,personal:false,archived:false,items:[],feedback:[]});
  const projectCheck=path+'&shared=1&work=1';
  const work=await ok(call(projectCheck));
  assert.equal(work.workMark,FlowMemory.workMark([feedback]));
  assert.deepEqual(work.feedback,[]);assert.deepEqual(work.items,[]);
  assert.doesNotMatch(JSON.stringify(work),/qa-one|待跟进|内部跟进事项|反馈|原文/);
  assert.notEqual(work.workMark,FlowMemory.workMark([{...feedback,text:'改正文，时间相同'}]));
  const cited=await ok(call(projectCheck+'&feedback=qa-one&threads=original'));
  assert.deepEqual(cited.feedback,before.feedback);
  assert.equal(cited.workMark,work.workMark);
  assert.doesNotMatch(JSON.stringify(cited),/内部跟进事项|成员|owner|dueDate|payload|原文/);
  const otherWork=await ok(call(projectCheck,null,root,'west'));
  assert.equal(otherWork.workMark,FlowMemory.workMark([{...feedback,status:'已处理'}]));
  assert.notEqual(work.workMark,otherWork.workMark);
  for(const bad of [path+'&work=1',projectCheck+'&work=1',path+'&shared=1&work=0',entry+'&work=1'])
    await ok(call(bad),400);
  await ok(call(projectCheck,null,member),403);
  await ok(call(request,null,member),403);
  await ok(call(request,null,{...root,kind:'service'}),403);
  await ok(call(request,add('forged')),400);
  const ids=Array.from({length:30},(_,i)=>'key'+i).join(',');
  await ok(call(path+'&threads='+ids));
  for(const args of ['&threads=','&threads=a,,b','&threads=a,a','&threads=a&threads=b','&feedback=../a','&feedback=x,x',
    '&view=story','&q=literal','&before=1','&kind=progress','&threads='+ids+'&feedback=x'])await ok(call(path+args),400);
  await ok(call(entry,update(initial,'withdraw')));
  const next=await ok(call(request));
  assert.equal(next.items.find(r=>r.id==='original').state,'withdrawn');
  await save(2,{...feedback,demandId:null});
  assert.deepEqual((await ok(call(request))).feedback,[]);
  assert.equal((await ok(call(projectCheck))).workMark,FlowMemory.workMark([]));
  await edit(3,{...row,visibility:'private'});
  await ok(call(projectCheck),404);
  await ok(call(request,null,admin),404);
  const personal=await ok(call(path));
  assert.equal(personal.personal,true);
  const privateNote=(await ok(call(entry,add('secret',{demandVersion:personal.version})))).item;
  assert.equal(privateNote.personal,true);
  await edit(4,{...row,visibility:'workspace'});
  assert.deepEqual((await ok(call(path+'&threads=secret',null,admin))).items,[]);
});

test('one model turn can verify at most three exact open shared excerpts independently of recency',async t=>{
  const {call,add,update,edit,grant,version}=await setup(t);
  await grant(0,admin,'system:admin');await grant(1,member,'system:member');
  const first=(await ok(call(entry,add('early',{text:'先核对回传再评估'.repeat(35)+'未展示的长尾',kind:'decision',via:'chat'})))).item;
  const second=(await ok(call(entry,add('second',{kind:'blocker',text:'端上版本还在核对'})))).item;
  const third=(await ok(call(entry,add('third',{kind:'hypothesis',text:'可能与素材有关'})))).item;
  await ok(call(entry,add('other',{kind:'decision',text:'不是这次选的决定'})));
  for(let i=0;i<17;i++)await ok(call(entry,add('later'+i,{kind:'progress',text:'日常动态'+i})));
  const path=entry+'&view=attachments',request=path+'&threads=second,early,third';
  const read=await ok(call(request,null,admin));
  assert.equal(read.version,version);assert.equal(read.personal,false);assert.equal(read.archived,false);
  assert.deepEqual(read.items.map(r=>[r.id,r.version,r.kind]),[['second',1,'blocker'],['early',1,'decision'],['third',1,'hypothesis']]);
  assert.equal(read.items[1].via,'chat');
  assert.equal(read.items[1].text,first.text.slice(0,220)+'…');
  assert.doesNotMatch(JSON.stringify(read),/未展示的长尾|不是这次选的|日常动态|author|originId|payload|eventId|actor|reason/);
  assert.deepEqual((await ok(call(request,null,root,'west'))).items,[]);
  await ok(call(request,null,member),403);
  await ok(call(request,null,{...root,kind:'service'}),403);
  await ok(call(request,add('unknown')),400);
  for(const suffix of ['','&threads=','&threads=early,early','&threads=early,second,third,other',
      '&threads=early&threads=other','&threads=early&view=versions','&threads=early&feedback=bad',
      '&threads=early&q=x','&threads=early&export=1','&threads=bad/id','&threads=early&history=early']){
    await ok(call(path+suffix),400);
  }
  await ok(call(entry,update(first,'supersede',{text:'只看最新确认',reason:'不要附带内部原因'})));
  await ok(call(entry,update(second,'withdraw')));
  await ok(call(entry,update(third,'verify',{state:'refuted',result:'已有核对结果'})));
  const changed=await ok(call(request));
  assert.deepEqual(changed.items.map(n=>[n.id,n.version,n.text]),[['early',2,'只看最新确认']]);
  assert.doesNotMatch(JSON.stringify(changed),/内部原因|端上版本|核对结果/);
  await edit(1,{...row,visibility:'private'});
  await ok(call(request),404);await ok(call(request,null,admin),404);
  const personal=await ok(call());
  await ok(call(entry,add('private',{demandVersion:personal.version})));
  await edit(2,{...row,visibility:'workspace'});
  assert.deepEqual((await ok(call(path+'&threads=private'))).items,[]);
  await edit(3,{...row,archived:true});await ok(call(request),404);
});

const statusRoute='/api/agent/v1/suggestions';
const followItem=(id,n,override={})=>({id,demandId:1,text:'核对分区',owner:'',dueDate:'',meetingDate:'2026-12-04',
  meeting:'',status:'待跟进',createdAt:date,updatedAt:date,updates:[],sourceMemory:{id:n.id,version:n.version},...override});
const followWrite=v=>({c:'feedback',k:v.id,v});
test('new follow-up links check the live project and the exact shared revision, while old tasks remain editable',async t=>{
  const {call,add,update,sql}=await setup(t);
  const n=(await ok(call(entry,add('origin',{kind:'blocker',text:'等待核对分区'})))).item;
  const task=followItem('first-task',n);
  const save=(revision,v,company='default',more=[])=>call('/api/workspace',{revision,changes:[...more,followWrite(v)]},root,company);
  await ok(save(1,task,'west'),409);
  await ok(save(1,task),200);
  await ok(call(entry,update(n,'withdraw')));
  const invalid=await ok(save(2,{...task,id:'new-task'},'default',[change({...row,title:'不应一起写入'})]),409);
  assert.match(invalid.error,/手记/);
  const snapshot=await ok(call('/api/workspace'));
  assert.equal(snapshot.revision,2);
  assert.equal(snapshot.records.demands[0].title,row.title);
  assert.deepEqual(snapshot.records.feedback,[task]);
  await ok(save(2,{...task,text:'按已保存的任务完成复核',status:'已处理'}));
  await ok(save(3,{...task,sourceMemory:{id:'other',version:1}}),409);
  await ok(save(3,{...task,demandId:2}),409);
  assert.equal(sql("SELECT count(*) n FROM workspace_records WHERE collection='feedback'")[0].n,1);
});
test('follow-up registration rejects stale, private, resolved and detached evidence including mixed updates',async t=>{
  const {call,add,update,edit,version}=await setup(t);
  const write=(revision,n,more=[])=>call('/api/workspace',{revision,changes:[followWrite(followItem('task',n)),...more]});
  const n=(await ok(call(entry,add('start',{text:'分区缺失',kind:'blocker'})))).item;
  const done=(await ok(call(entry,update(n,'verify',{state:'resolved',result:'已经补齐'})))).item;
  await ok(write(1,n),409);
  await ok(write(1,done),409);
  const current=(await ok(call(entry,add('active')))).item;
  for(const next of [null,{...row,archived:true},{...row,visibility:'private'}])await ok(write(1,current,[change(next)]),409);
  await edit(1,{...row,visibility:'private'});
  const own=await ok(call(entry));
  const personal=(await ok(call(entry,add('personal',{demandVersion:own.version})))).item;
  assert.notEqual(own.version,version);
  await ok(write(2,current),409);
  await edit(2,{...row,visibility:'workspace'});
  await ok(write(3,personal),409);
  await ok(write(3,current));
});
const reference=({id,version})=>({id,version});
const linkedStatus=(note,eventId='trail',state='暂停')=>({schemaVersion:1,eventId,target:{demandId:'1'},
  action:'demand.status',evidenceType:'statement',values:{state},memory:reference(note)});
const statusApproval={version:1,decision:'approve'};
test('an old approval remains findable under 23 later dispositions, scoped by project and exact confirmation time',async t=>{
  const h=await setup(t),{call,grant}=h;
  await grant(0,admin,'system:admin');await grant(1,member,'system:member');
  const original=await recordStatus(h);
  const item=await ok(call(statusRoute,linkedStatus(original)),201);
  const approval=await ok(call(statusRoute+'/'+item.id+'/decision',statusApproval,admin));
  const extra={...linkedStatus(original,'later','待排期'),memory:undefined};
  for(let i=0;i<23;i++){
    const next=await ok(call(statusRoute,{...extra,eventId:'noise-'+i}),201);
    await ok(call(statusRoute+'/'+next.id+'/decision',{version:1,decision:'reject'}));
  }
  const regular=statusRoute+'?view=history&demandId=1';
  const recent=await ok(call(regular));
  assert.equal(recent.count,24);
  assert.ok(recent.items.every(m=>m.id!==item.id));
  const stamp=approval.decidedAt,path=regular+'&statusAt='+stamp;
  const matching=await ok(call(path,null,admin));
  assert.equal(matching.count,1);
  assert.deepEqual(matching.items.map(m=>m.id),[item.id]);
  assert.deepEqual(matching.items[0].source.memory,reference(original));
  assert.doesNotMatch(JSON.stringify(matching),/素材回查|checkpoint|private_to/);
  assert.equal((await ok(call(path+',2026-12-02T00:00:00.000Z'))).count,1);
  assert.equal((await ok(call(path,null,root,'west'))).count,0);
  assert.equal((await ok(call(path.replace('demandId=1','demandId=2')))).count,0);
  await ok(call(path,null,member),403);
  for(const value of ['',stamp+','+stamp,'2026-02-30T01:00:00.000Z','2026-01-01',stamp+'&statusAt='+stamp,stamp+'&demandId=1',
    Array.from({length:21},(_,i)=>new Date(1780000000000+i).toISOString()).join(',')])
    await ok(call(regular+'&statusAt='+value),400);
  await ok(call(statusRoute+'?view=counts&demandId=1&statusAt='+stamp),400);
  await ok(call(statusRoute+'?view=history&statusAt='+stamp),400);
  assert.equal((await ok(call(regular))).count,24);
});
const recordStatus=async(h,text='项目已暂停，先处理素材回查',actor=root)=>(await ok(h.call(entry,
  h.add(crypto.randomUUID(),{text,kind:'progress'}),actor))).item;

test('only explicit, owned, current status evidence can link a shared preview and is not copied as prose',async t=>{
  const h=await setup(t),{call,grant,sql}=h;
  await grant(0,admin,'system:admin');await grant(1,member,'system:member');
  const n=await recordStatus(h),body=linkedStatus(n);
  for(const memory of [null,{},[],{...body.memory,version:0},{...body.memory,quote:'text'},{...body.memory,id:'a/b'}])
    await ok(call(statusRoute,{...body,memory}),422);
  await ok(call(statusRoute,{...body,source:{kind:'workspace'}}),422);
  await ok(call(statusRoute,{...body,action:'schedule.update',evidenceType:'plan',
    values:{planStart:'2026-12-12',planEnd:'2026-12-13'}}),422);
  await ok(call(statusRoute,body,admin),409);
  await ok(call(statusRoute,body,member),403);
  await ok(call(statusRoute,body,root,'west'),409);
  await ok(call(statusRoute,linkedStatus(n,'bad','开发中')),409);
  await ok(call(statusRoute,linkedStatus({...n,version:2})),409);
  const uncertain=await recordStatus(h,'如果项目已暂停，需要再确认');
  await ok(call(statusRoute,linkedStatus(uncertain)),409);
  const created=await ok(call(statusRoute,body),201);
  assert.deepEqual(created.source,{kind:'workspace',authorRef:root.subject,memory:reference(n)});
  assert.equal(created.memoryStatus,'current');
  assert.equal((await ok(call(statusRoute,body))).id,created.id);
  await ok(call(statusRoute,{...body,eventId:'concurrent'}),409);
  assert.equal(sql('SELECT * FROM agent_suggestions').length,1);
  assert.doesNotMatch(JSON.stringify(created),/素材回查|checkpoint|private_to/);
  assert.doesNotMatch(JSON.stringify(await ok(call(statusRoute+'?view=counts&topics=1'))),new RegExp(n.id));
  assert.equal((await ok(call(statusRoute+'?view=pending',null,admin))).items[0].memoryStatus,'current');
  await recordStatus(h,'本周素材比对完成');
  await recordStatus(h,'项目已恢复',admin);
  const path=statusRoute+'/'+created.id+'/decision';
  const result=await ok(call(path,statusApproval,admin));
  assert.equal(result.status,'approved');
  assert.equal((await ok(call(path,statusApproval,admin))).resultVersion,result.resultVersion);
  assert.equal((await ok(call(statusRoute+'?view=history'))).items[0].source.memory.id,n.id);
  assert.doesNotMatch(JSON.stringify(sql('SELECT * FROM audit_events')),/素材回查/);
  const project=(await ok(call('/api/workspace'))).records.demands[0];
  assert.equal(project.state,'暂停');assert.equal(project.logs.length,1);
  assert.doesNotMatch(JSON.stringify(project),/素材回查/);
});

test('a newer thread or withdrawal blocks only the linked status, even across edits, and permits dismissal',async t=>{
  const h=await setup(t),{call,update,version}=h;
  const n=await recordStatus(h),body=linkedStatus(n);
  const created=await ok(call(statusRoute,body),201),path=statusRoute+'/'+created.id;
  const revise={version:1,demandVersion:version,values:{state:'开发中'}};
  const edited=await ok(call(path+'/revise',revise));
  assert.equal(edited.version,2);assert.equal(edited.memoryStatus,'current');
  assert.deepEqual(edited.source.memory,reference(n));
  await recordStatus(h,'项目已恢复');
  assert.equal((await ok(call(path))).memoryStatus,'changed');
  assert.equal((await ok(call(statusRoute))).items[0].memoryStatus,'changed');
  assert.equal((await ok(call(statusRoute,body))).id,created.id);
  await ok(call(path+'/revise',{...revise,version:2}),409);
  await ok(call(path+'/decision',{...statusApproval,version:2}),409);
  assert.equal((await ok(call(path+'/decision',{decision:'reject',version:2}))).status,'rejected');
  await ok(call(statusRoute,{...body,eventId:'again'}),409);
  const n2=await recordStatus(h);
  const second=await ok(call(statusRoute,linkedStatus(n2,'second')),201);
  await ok(call(entry,update(n2,'withdraw')));
  await ok(call(statusRoute+'/'+second.id+'/decision',statusApproval),409);
  assert.equal((await ok(call())).version,version);
  const manual=await ok(call(statusRoute,{...body,eventId:'manual',memory:undefined}),201);
  assert.equal(manual.memoryStatus,undefined);
  assert.equal((await ok(call(statusRoute+'/'+manual.id+'/decision',statusApproval))).status,'approved');
});

test('linked status and follow-up checks include withdrawals committed during preview creation and final writes',async t=>{
  const h=await setup(t),{call,sql,db,version}=h;
  const batch=db.batch.bind(db);
  function withdrawDuring(thread,pattern){
    let insert=true;
    db.batch=statements=>{
      if(insert&&statements.some(s=>pattern.test(s.sql))){
        insert=false;
        batch([db.prepare(`INSERT INTO project_memory
          (company,demand,thread,revision,event_id,actor,private_to,kind,state,at,payload,command_hash,nonce)
          SELECT company,demand,thread,revision+1,event_id||'race',actor,private_to,kind,'withdrawn',at,
          json_set(payload,'$.state','withdrawn','$.version',revision+1),command_hash,nonce FROM project_memory WHERE thread=?`).bind(thread)]);
      }
      return batch(statements);
    };
    return ()=>assert.equal(insert,false);
  }
  const old=await recordStatus(h),ran=withdrawDuring(old.id,/INSERT INTO agent_suggestions/);
  await ok(call(statusRoute,linkedStatus(old)),409);ran();
  assert.equal(sql('SELECT id FROM agent_suggestions').length,0);
  const next=await recordStatus(h),card=await ok(call(statusRoute,linkedStatus(next)),201);
  const raced=withdrawDuring(next.id,/UPDATE agent_suggestions SET state='approved'/);
  await ok(call(statusRoute+'/'+card.id+'/decision',statusApproval),409);raced();
  assert.equal((await ok(call())).version,version);
  assert.equal(sql('SELECT state FROM agent_suggestions')[0].state,'pending');
  assert.equal((await ok(call('/api/workspace'))).records.demands[0].state,row.state);
  const live=await recordStatus(h,'项目已暂停，等待分区更新');
  const lost=withdrawDuring(live.id,/UPDATE workspace_head/);
  const attempted={revision:1,changes:[followWrite(followItem('race-task',live))]};
  const failure=await ok(call('/api/workspace',attempted),409);lost();
  assert.equal(failure.code,'MEMORY_SOURCE_CHANGED');
  assert.equal(sql("SELECT count(*) n FROM workspace_records WHERE collection='feedback'")[0].n,0);
  assert.equal((await ok(call('/api/workspace'))).revision,1);
});

test('small historical workspace imports retain linked tasks without recreating or granting access to absent notes',async t=>{
  const {call,sql}=await setup(t);
  const task=followItem('from-backup',{id:'external-note',version:3});
  await ok(call('/api/workspace',{revision:1,origin:'backup',changes:[followWrite(task)]}));
  assert.deepEqual((await ok(call('/api/workspace'))).records.feedback,[task]);
  assert.equal(sql('SELECT count(*) n FROM project_memory')[0].n,0);
  assert.deepEqual((await ok(call(entry+'&history=external-note&revision=3'))).items,[]);
  await ok(call('/api/workspace',{revision:2,changes:[followWrite({...task,status:'已处理'})]}));
  await ok(call('/api/workspace',{revision:3,changes:[followWrite({...task,id:'new-copy'})]}),409);
});

test('follow-up guard works in a named company and validates the whole batch without invalidating an unchanged source',async t=>{
  const {call,add,update}=await setup(t);
  const journal=body=>ok(call(entry,body,root,'west'));
  const source=(await journal(add('source-in-west'))).item;
  const task=followItem('linked',source);
  const write=(revision,items)=>call('/api/workspace',{revision,changes:items.map(followWrite)},root,'west');
  await ok(write(1,[task,{...task,id:'different',sourceMemory:{id:'unrelated',version:1}}]),409);
  const before=await ok(call('/api/workspace',null,root,'west'));
  assert.equal(before.revision,1);
  assert.deepEqual(before.records.feedback,[]);
  await ok(write(1,[task]));
  const corrected=(await journal(update(source,'correct',{kind:'hypothesis',text:'对账后需核对实验覆盖'}))).item;
  await ok(write(2,[{...task,id:'stale'}]),409);
  const newTask=followItem('current',corrected);
  await ok(write(2,[{...task,status:'已处理'},newTask]));
  assert.equal((await ok(call('/api/workspace',null,root,'west'))).records.feedback.length,2);
  assert.deepEqual((await ok(call('/api/workspace'))).records.feedback,[]);
});

test('a page of linked statuses uses one bounded evidence read, with distinct projects and no contact details',async t=>{
  const h=await setup(t),{call,db}=h;
  const list=Array.from({length:21},(_,i)=>i+2);
  await ok(call('/api/workspace',{revision:1,changes:list.map(id=>({c:'demands',k:String(id),v:{...row,id,title:'需求 '+id}}))}));
  for(const id of list){
    const path='/api/project-memory?id='+id;
    const demandVersion=(await ok(call(path))).version;
    const n=(await ok(call(path,{demandVersion,op:'add',kind:'progress',text:'项目已暂停，等待私有说明',eventId:'shared-reference'}))).item;
    await ok(call(statusRoute,{...linkedStatus(n,'preview-'+id),target:{demandId:String(id)}}),201);
    if(id%2===0)await ok(call(path,{demandVersion,op:'add',kind:'progress',text:'项目已恢复',eventId:'current'}));
  }
  const prepare=db.prepare.bind(db);
  let reads=0;
  db.prepare=query=>{if(query.includes('JOIN project_memory root'))reads++;return prepare(query);};
  const counts=await ok(call(statusRoute+'?view=counts&topics=1'));
  assert.equal(counts.count,21);
  assert.equal(reads,0);
  for(const page of [1,2]){
    const result=await ok(call(statusRoute+'?page='+page));
    assert.equal(reads,page);
    assert.equal(result.items.length,page===1?20:1);
    for(const card of result.items)assert.equal(card.memoryStatus,+card.demandId%2===0?'changed':'current');
    assert.doesNotMatch(JSON.stringify(result),/私有说明|newer.actor|checkpoint/);
  }
});

test('current status reports respect an earlier change, later recovery, pending work and partial reads',()=>{
  const original={id:'start',seq:1,version:1,kind:'progress',text:'项目已暂停',at:date,mine:true,state:'open',personal:false,segment:1};
  const show=(notes,logs=[],topic={})=>FlowEvidence.statusReply({...row,logs},{
    stage:1,owner:'模拟成员',projection:notes&&ProjectFocus.projectNotes(notes,{segment:1,personal:false}),queue:true,topic});
  const changed=show([original],[],{status:2,observations:{count:4,text:'不要带出'}});
  assert.deepEqual(changed.lines.map(r=>r.source.type),['overview','memory','inbox']);
  assert.deepEqual(changed.lines[1].source,{type:'memory',id:'start',version:1});
  assert.match(FlowEvidence.text(changed),/待排期.*模拟成员.*第 1 段/);
  assert.match(FlowEvidence.text(changed),/与登记不同/);
  assert.match(FlowEvidence.text(changed),/状态建议 2 条/);
  assert.doesNotMatch(JSON.stringify(changed),/不要带出/);
  const later={...original,id:'resume',seq:2,text:'项目已恢复',at:'2026-12-05T10:00:00Z'};
  const back=show([later,original]);
  assert.equal(back.lines[1].source.id,'resume');
  assert.match(back.notice,/未指定恢复到哪个阶段/);
  assert.doesNotMatch(FlowEvidence.text(back),/项目已暂停/);
  const changedLater=show([original],[{text:'确认需求状态（工作台） 暂停 → 待排期',at:'2026-12-10T12:00:00Z'}]);
  assert.equal(changedLater.lines.length,1);
  assert.equal(changedLater.lines[0].source.type,'history');
  const gap=show(null,[],null);
  assert.match(gap.lines[0].text,/待排期/);
  assert.match(gap.notice,/手记暂时无法读取.*状态建议暂时无法读取/);
});

test('status evidence requires the current project itself to change, not a subtask, quote or other project',async t=>{
  const h=await setup(t);
  const hint=text=>FlowMemory.statusHint({kind:'progress',text,state:'open'});
  for(const [text,state] of [['研发已经开始开发','开发中'],['进展：今天开始实验','实验中'],
    ['刚才，项目已暂停','暂停'],['项目已进入待排期','待排期'],['项目已结束调研',''],
    ['“项目已经暂停了”，是上周的结论',''],['项目已暂停。随后项目进入开发阶段','']])
    assert.equal(hint(text),state,text);
  for(const text of ['研发已开工单','研发已开始开发者测试','项目已结束第一阶段','今天项目已结束调研','项目已结束前的安排',
    '项目已暂停排期','决定暂停实验组 C','之前项目已暂停，现在在开发','如果需求已结束，再整理文档','等项目已结束后再看',
    '下个月项目已结束','参照上次的记录：项目已结束','旧项目已暂停，当前需求继续','群里有人说项目已暂停',
    '文档写着“项目已结束”','如流里说研发已开工。','产品说项目已暂停','项目已暂停，只是举例','项目已暂停是旧记录',
    '素材实验已暂停','我估计项目已结束','项目已暂停，需求已结束','项目状态是否为暂停','需求已暂停了么',
    '可能今天开始实验','项目要暂停','项目状态改为暂停','当前状态：实验中？','产品设计已完成','研发已排期'])
    assert.equal(hint(text),'',text);
  const current=await recordStatus(h);
  for(const text of ['研发已开工单','文档写着项目已结束','其他项目已进入开发阶段'])await recordStatus(h,text);
  const read=async()=>(await ok(h.call(entry+'&view=attention&ids=1'))).projects[0].items.filter(n=>n.hint);
  assert.equal((await read())[0].id,current.id);
  for(const [state,text] of [['待排期','这个需求目前待排期'],['产品方案设计','项目已进入产品方案设计'],
    ['技术/设计方案产出','当前项目状态是技术/设计方案产出'],['开发中','项目已进入开发中'],['实验中','本项目现在处于实验中'],
    ['暂停','需求状态是暂停'],['已结束','该需求已结束。']]){
    assert.equal(hint(text),state,text);
    const n=await recordStatus(h,text);
    const [candidate]=await read();
    assert.deepEqual([candidate.id,candidate.hint],[n.id,state],text);
  }
});
test('linked attention returns only review metadata for unfinished tasks, in the current visible company',async t=>{
  const {call,add,update,grant,edit}=await setup(t);
  const path='/api/project-memory?view=attention&ids=1';
  const read=async(company='default',who=root)=>ok(call(path+'&linked=1',null,who,company));
  const write=(v,tasks,company)=>ok(call('/api/workspace',{revision:v,changes:tasks.map(followWrite)},root,company));
  await grant(0,admin,'system:admin');
  await grant(1,member,'system:member');
  const origin={kind:'blocker',text:'只有访问手记才会读到的阻塞'};
  const n=(await ok(call(entry,add('same',origin)))).item;
  const f=followItem('linked',n,{updatedAt:'2020-01-01T00:00:00.000Z',createdAt:'2020-01-01T00:00:00.000Z'});
  await write(1,[f,{...f,id:'duplicate'}]);
  const done=(await ok(call(entry,update(n,'verify',{state:'resolved',result:'私有输入不可附加'})))).item;
  const unrelated=(await ok(call(entry,add('not-linked',origin)))).item;
  await ok(call(entry,update(unrelated,'verify',{state:'resolved',result:'非任务原记录'})));
  const other=(await ok(call(entry,add('same'),root,'west'))).item;
  await write(1,[f],'west');
  await ok(call(entry,update(other,'verify',{state:'refuted',result:'仅西区'}),root,'west'));
  assert.deepEqual((await ok(call(path))).projects[0].items,[]);
  assert.equal((await read('west')).projects[0].items[0].state,'refuted');
  const brief=(await read()).projects[0].items;
  assert.deepEqual(brief,[{id:n.id,kind:'blocker',state:'resolved',version:2,at:done.at,personal:false}]);
  assert.deepEqual((await read('default',admin)).projects[0].items,brief);
  await ok(call(path+'&linked=1',null,member),403);
  await write(2,[{...f,status:'已处理'},{...f,id:'duplicate',updatedAt:'2030-01-01T00:00:00.000Z'}]);
  assert.deepEqual((await read()).projects[0].items,[]);
  await write(3,[f]);
  const reopened=(await ok(call(entry,update(done,'reopen')))).item;
  assert.deepEqual((await read()).projects[0].items.map(x=>x.state),['open']);
  const resolved=(await ok(call(entry,update(reopened,'verify',{state:'resolved'})))).item;
  assert.equal((await read()).projects[0].items[0].version,4);
  await ok(call(entry,update(resolved,'withdraw')));
  assert.deepEqual((await read()).projects[0].items,[]);
  await edit(4,{...row,visibility:'private'});
  assert.deepEqual((await read('default',admin)).projects,[]);
  assert.deepEqual((await read()).projects[0].items,[]);
});
test('a reviewed follow-up can only finish its own task against the exact current resolution',async t=>{
  const {call,add,update}=await setup(t);
  const workspace='/api/workspace',item=(await ok(call(entry,add('project-check',{kind:'blocker',text:'等待数据'})))).item;
  const task=followItem('task-check',item),completed={...task,status:'已处理'};
  const edit=(revision,record=completed,extra={})=>call(workspace,{revision,changes:[followWrite(record)],...extra});
  const feedbackReview={version:2,state:'resolved'},confirm={feedbackReview};
  await ok(edit(1,undefined,confirm),409);
  await ok(edit(1,task));
  await ok(edit(2,undefined,confirm),409);
  const result=(await ok(call(entry,update(item,'verify',{state:'resolved',result:'已核实'})))).item;
  for(const ref of [null,{},'bad',{version:1,state:'resolved'},{version:2,state:'open'},{...feedbackReview,raw:'bad'}])
    await ok(edit(2,completed,{feedbackReview:ref}),400);
  await ok(edit(2,completed,{...confirm,origin:'backup'}),400);
  await ok(edit(2,task,confirm),400);
  await ok(edit(2,{...completed,sourceMemory:undefined},confirm),400);
  await ok(edit(2,{...completed,sourceMemory:{...task.sourceMemory,id:'unrelated'}},confirm),409);
  await ok(edit(2,{...completed,demandId:2},confirm),409);
  await ok(edit(2,{...completed,id:'other'},confirm),409);
  await ok(edit(2,completed,{feedbackReview:{version:2,state:'supported'}}),409);
  assert.equal((await ok(call(workspace))).revision,2);
  await ok(edit(2,completed,confirm));
  const saved=(await ok(call(workspace))).records.feedback;
  assert.deepEqual(saved,[completed]);
  await ok(edit(3,completed,confirm),409);
  await ok(call(entry,update(result,'reopen')));
  await ok(edit(3,task));
  assert.equal((await ok(edit(4,completed,confirm),409)).code,'MEMORY_SOURCE_CHANGED');
  await ok(edit(4,completed));
});
test('company task review checks include a withdrawal inside the commit, without modifying the task or the journal',async t=>{
  const {call,db,add,update}=await setup(t);
  const route=(path,body)=>call(path,body,root,'west');
  const workspace='/api/workspace';
  const note=(await ok(route(entry,add('idea-check')))).item;
  const task=followItem('idea-task',note);
  await ok(route(workspace,{revision:1,changes:[followWrite(task)]}));
  const result=(await ok(route(entry,update(note,'verify',{state:'refuted',result:'核对后不成立'})))).item;
  const body={revision:2,changes:[followWrite({...task,status:'已处理'})],feedbackReview:{version:result.version,state:result.state}};
  const batch=db.batch.bind(db);
  let intercept=true;
  db.batch=statements=>{
    if(intercept&&statements.some(s=>/UPDATE company_profiles SET revision/.test(s.sql))){
      intercept=false;
      batch([db.prepare(`INSERT INTO project_memory
        (company,demand,thread,revision,event_id,actor,private_to,kind,state,at,payload,command_hash,nonce)
        SELECT company,demand,thread,revision+1,'remove-at-submit',actor,private_to,kind,'withdrawn',at,
        json_set(payload,'$.state','withdrawn','$.version',revision+1),command_hash,nonce FROM project_memory
        WHERE company='west' AND thread=? AND revision=2`).bind(note.id)]);
    }
    return batch(statements);
  };
  const error=await ok(route(workspace,body),409);
  assert.equal(intercept,false);assert.equal(error.code,'MEMORY_SOURCE_CHANGED');
  const after=await ok(route(workspace));
  assert.equal(after.revision,2);assert.deepEqual(after.records.feedback,[task]);
  const another=(await ok(route(entry,add('idea-again')))).item;
  const next=followItem('other',another);
  await ok(route(workspace,{revision:2,changes:[followWrite(next)]}));
  await ok(route(entry,update(another,'verify',{state:'refuted'})));
  await ok(route(workspace,{...body,revision:3,changes:[followWrite({...next,status:'已处理'})]}));
  assert.equal((await ok(route(workspace))).records.feedback.find(f=>f.id===next.id).status,'已处理');
});

test('team update marker detects new statements, late withdrawals and empty pages without exposing private history',async t=>{
  const {call,add,update,edit,grant}=await setup(t);
  await grant(0,admin,'system:admin');await grant(1,member,'system:member');
  const page=entry+'&shared=1',status=entry+'&view=versions&shared=1',read=status+'&threads=first,private';
  const initial=await ok(call(page));
  assert.equal(initial.cutoff,0);assert.equal((await ok(call(read))).cutoff,0);
  assert.equal((await ok(call(entry))).cutoff,undefined);
  await ok(call(status,null,member),403);
  await ok(call(page,null,{...root,kind:'service'}),403);
  await ok(call(page,add('invalid')),400);
  for(const args of ['&shared=0','&shared=1&shared=1','&shared=1&limit=1&limit=2','&shared=1&view=story',
    '&shared=1&q=test','&shared=1&export=1','&shared=1&view=attachments&threads=A','&shared=1&kind=decision',
    '&view=versions&shared=1&shared=1','&view=versions&shared=1&limit=1'])await ok(call(entry+args),400);
  const one=(await ok(call(entry,add('first',{kind:'progress',text:'回传恢复'})))).item;
  const same=await ok(call(read,null,admin));
  assert.equal(same.cutoff,(await ok(call(page+'&limit=1',null,admin))).cutoff);
  assert.ok(same.cutoff>0);
  assert.equal((await ok(call(page,null,root,'west'))).cutoff,0);
  const two=(await ok(call(entry,add('urgent',{kind:'blocker',text:'可能需要重新回传'})))).item;
  const next=await ok(call(read));
  assert.deepEqual(next.items,same.items);
  assert.ok(next.cutoff>same.cutoff);
  assert.doesNotMatch(JSON.stringify(next),/回传|urgent/);
  await ok(call(entry,update(two,'withdraw')));
  await ok(call(entry,update(one,'withdraw')));
  const empty=await ok(call(page));
  assert.deepEqual(empty.items,[]);assert.deepEqual(empty.heads,[]);
  assert.ok(empty.cutoff>next.cutoff);assert.equal((await ok(call(read))).cutoff,empty.cutoff);
  await edit(1,{...row,visibility:'private'});
  const personal=await ok(call(entry));
  const secret=(await ok(call(entry,add('private',{demandVersion:personal.version,kind:'decision',text:'个人备忘'})))).item;
  assert.equal(secret.personal,true);
  await ok(call(page),404);await ok(call(read),404);
  await edit(2,{...row,visibility:'workspace'});
  const restored=await ok(call(page));
  assert.deepEqual(restored.items,[]);assert.deepEqual(restored.heads,[]);
  assert.equal(restored.cutoff,empty.cutoff);
  const meta=await ok(call(read));
  assert.equal(meta.cutoff,empty.cutoff);assert.equal(meta.items.some(n=>n.id==='private'),false);
  assert.equal((await ok(call(entry))).items[0].id,'private');
});

test('reviewed clauses commit together once, keep editable threads and never mutate the workspace',async t=>{
  const {call,sql,version,update,edit}=await setup(t);
  const initial=await ok(call('/api/workspace'));
  const parts=ProjectSense.split('安卓回传已恢复，iOS 还卡在归因，先不放量，周五小王复核 CPA');
  const batch={eventId:'clauses-1',op:'capture',demandVersion:version,parts,via:'chat'};
  for(const values of [{parts:[]},{parts:[parts[0],parts[0]]},{parts:[...parts,{kind:'invalid',text:'x'}]},
    {parts:[{kind:'decision',text:'x',origin:{kind:'message'}}]},{text:'未选中内容'},{parts:Array(8).fill(parts[1])}]){
    await ok(call(entry,{...batch,...values}),400);
  }
  await ok(call(entry,{...batch,demandVersion:'stale'}),409);
  assert.equal(sql('SELECT count(*) n FROM project_memory')[0].n,0);
  const saved=await ok(call(entry,batch));
  assert.equal(saved.replayed,false);
  assert.deepEqual(saved.items.map(x=>x.kind),['progress','blocker','decision','action']);
  assert.ok(saved.items.every((n,i)=>n.text===parts[i].text&&n.capture.part===i+1&&n.capture.count===4&&n.via==='chat'&&n.mine));
  assert.equal(new Set(saved.items.map(n=>n.id)).size,4);
  assert.equal(new Set(saved.items.map(n=>n.at)).size,1);
  const retry=await ok(call(entry,batch));
  assert.equal(retry.replayed,true);assert.deepEqual(retry.items,saved.items);
  await ok(call(entry,{...batch,parts:parts.slice(0,2)}),409);
  assert.equal((await ok(call(entry,undefined,root,'west'))).items.length,0);
  assert.equal((await ok(call())).items.length,4);
  const same=entry+'&view=capture&thread='+saved.items[2].id+'&version=1';
  assert.deepEqual((await ok(call(same))).items.map(n=>n.text),parts.map(p=>p.text));
  await ok(call(same+'&q=search'),400);
  await ok(call(same+'&version=2'),400);
  await ok(call(same,undefined,root,'west'),409);
  const audit=sql("SELECT * FROM audit_events WHERE action='project.memory'");
  assert.equal(audit.length,1);
  assert.match(audit[0].detail,/分项记录 · 4 条/);
  assert.doesNotMatch(JSON.stringify(audit),/小王|放量|归因/);
  assert.deepEqual(await ok(call('/api/workspace')),initial);
  await ok(call(entry,update(saved.items[1],'verify',{state:'resolved',result:'已复核'})));
  assert.equal((await ok(call(entry,batch))).items.length,4);
  assert.deepEqual((await ok(call())).items.map(x=>x.state),['resolved','open','open','open']);
  assert.equal((await ok(call(same))).items[1].state,'resolved');
  await ok(call(entry,update(saved.items[0],'withdraw')));
  const left=(await ok(call(same))).items;
  assert.deepEqual(left.map(n=>n.capture.part),[2,3,4]);
  assert.doesNotMatch(JSON.stringify(left),/安卓回传/);
  await edit(1,{...row,visibility:'private'});
  await ok(call(same),409);
  await ok(call(entry,{...batch,eventId:'stale-2'}),409);
  const personal=await ok(call(entry,{...batch,demandVersion:(await ok(call())).version,eventId:'private-1'}));
  assert.ok(personal.items.every(x=>x.personal));
  assert.equal(sql("SELECT count(*) n FROM project_memory WHERE private_to<>''")[0].n,4);
  await edit(2,{...row,visibility:'workspace'});
  const overview=await ok(call(entry+'&view=overview'));
  assert.equal(overview.items.length,3);assert.ok(overview.items.every(x=>!x.personal));
});

test('waiting for three days binds the configured measure on the server without copying the SID into a note',async t=>{
  const {call,edit}=await setup(t);
  const withExperiment={...row,state:'实验中',sidStart:'2026-12-10',sid:'test-observation',placements:['feed']};
  await edit(1,withExperiment);
  const next=await ok(call());
  const parts=ProjectSense.split('先不放量，等够三天再看');
  const body={op:'capture',eventId:'watch-planned',demandVersion:next.version,parts};
  const saved=await ok(call(entry,body));
  assert.equal(saved.items[1].watchKey,ProjectFocus.watchKey(withExperiment));
  assert.equal(saved.items[0].watchKey,undefined);
  assert.equal(saved.items[1].segment,1);
  assert.doesNotMatch(JSON.stringify(saved),/test-observation/);
  const waiting=await ok(call(entry,{op:'add',eventId:'watch-manual',demandVersion:next.version,kind:'hypothesis',
    text:'我怀疑素材有影响，等数据齐全且干预后满三个完整日再复核'}));
  assert.equal(waiting.item.watchKey,saved.items[1].watchKey);
  const results=await ok(call('/api/project-memory?view=attention&ids=1'));
  const cues=results.projects[0].items.filter(n=>n.rule?.days);
  assert.equal(cues.length,2);
  assert.ok(cues.every(n=>n.rule.days===3&&n.watchKey===waiting.item.watchKey));
});

test('a later page of unrelated progress cannot hide a current disagreement or leak one to history, export or another audience',async t=>{
  const {call,add,edit,update}=await setup(t);
  const save=async(id,kind,text)=>(await ok(call(entry,add(id,{kind,text})))).item;
  const first=await save('one','decision','决定周五放量');
  const opposite=await save('two','decision','周五先不放量');
  for(let i=0;i<5;i++)await save('day'+i,'decision','决定核对准备事项 '+i);
  const last=await save('busy','progress','另有新进展');
  const shared=entry+'&limit=1&shared=1',question=entry+'&limit=1&kind=decision';
  for(const path of [entry+'&limit=1&view=overview',shared,question]){
    const page=await ok(call(path));
    assert.equal(page.items.length,1);
    assert.deepEqual(page.decisionPair.map(n=>n.id),[opposite.id,first.id]);
    assert.equal(page.next,page.items[0].seq);
  }
  const note=(await ok(call(shared))).heads.find(n=>n.kind==='decision');
  assert.equal(note.id,'day4');assert.equal(note.count,7);
  for(const suffix of ['&export=1','&history='+last.id,'&kind=progress','&view=story','&before='+last.seq,'&q=决定'])
    assert.equal((await ok(call(entry+'&limit=1'+suffix))).decisionPair,undefined,suffix);
  assert.equal((await ok(call(shared,undefined,root,'west'))).decisionPair,undefined);
  await edit(1,{...row,visibility:'private'});
  assert.equal((await ok(call(entry+'&view=overview&limit=1'))).decisionPair,undefined);
  await edit(2,{...row,visibility:'workspace'});
  await ok(call(entry,update(opposite,'withdraw',{demandVersion:(await ok(call())).version})));
  assert.equal((await ok(call(shared))).decisionPair,undefined);
});

test('brief rechecks active shared projects, latest links and follow-up versions in the current company only',async t=>{
  const {call,add,update,edit,grant,version}=await setup(t);
  await grant(0,admin,'system:admin');await grant(1,member,'system:member');
  const endpoint='/api/project-memory?view=attention&brief=1&ids=';
  await ok(call(endpoint+'1',null,member),403);
  for(const invalid of ['1,1','1&linked=1','1&brief=1','1&activity=1',Array.from({length:13},(_,i)=>i+1).join(',')])
    await ok(call(endpoint+invalid),400);
  await ok(call(endpoint.replace('attention','signals')+'1'),400);
  const review=async(who=admin,company='default')=>ok(call(endpoint+'1,2',null,who,company));
  const decision=(await ok(call(entry,add('decide',{kind:'decision',text:'决定不跑二期'})))).item;
  const blocker=(await ok(call(entry,add('blocked',{kind:'blocker',text:'样本延迟'})))).item;
  await ok(call(entry,add('newest',{kind:'progress',text:'暂时只写入项目的长篇文字'})));
  const rowBefore=(await review()).projects[0];
  assert.equal(rowBefore.version,version);assert.equal(rowBefore.workMark,FlowMemory.workMark([]));
  assert.deepEqual(rowBefore.updates.map(p=>p.id),['newest',decision.id]);
  assert.equal(rowBefore.items[0].text,'样本延迟');
  assert.doesNotMatch(JSON.stringify(rowBefore),/决定不跑二期|长篇文字|author|actor|payload|owner/);
  const task={id:'team-note',demandId:1,text:'线下跟进资料',owner:'',dueDate:'',meetingDate:'2026-12-04',
    meeting:'',status:'待跟进',createdAt:date,updatedAt:date,updates:[]};
  const save=(revision,v,company)=>ok(call('/api/workspace',{revision,changes:[{c:'feedback',k:v.id,v}]},root,company));
  await save(1,task);await save(1,{...task,status:'已处理'},'west');
  const changed=(await review()).projects[0],other=await review(root,'west');
  assert.equal(changed.version,version);
  assert.equal(changed.workMark,FlowMemory.workMark([task]));
  assert.doesNotMatch(JSON.stringify(changed),/线下跟进资料|team-note/);
  assert.equal(other.company,'west');assert.deepEqual(other.projects[0].items,[]);assert.deepEqual(other.projects[0].updates,[]);
  assert.equal(other.projects[0].workMark,FlowMemory.workMark([{...task,status:'已处理'}]));
  await ok(call(entry,update(decision,'withdraw')));await ok(call(entry,update(blocker,'withdraw')));
  assert.doesNotMatch(JSON.stringify(await review()),/blocked|decide|样本延迟/);
  await edit(2,{...row,state:'已结束'});assert.deepEqual((await review()).projects,[]);
  await save(3,{...task,demandId:null});await edit(4,{...row,visibility:'private'});
  assert.deepEqual((await review(root)).projects,[]);
});

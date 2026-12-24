import test from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '../server/sqlite.mjs';
import {workbenchApi} from '../server/member-access.mjs';
import '../dist/project-docs.js';
import '../dist/memory-extract.js';
const {items}=globalThis.FlowExtract;
const owner={issuer:'test',owner:true,subject:'qa-owner'};
const admin={issuer:'test',subject:'qa-manager'};
const doc={id:'meeting',kind:'会议纪要',version:1,updated:'2026-12-01T14:00:00Z',title:'周会结论',
  body:'## 决定\n- 保持两组原方案\n## 待验证\n1. 新用户可能更敏感\n## 待跟进\n- 检查分区\n- 复核版位'};
const base={id:1,title:'素材排序',owner:'',state:'实验中',cat:'广告体验',priority:'P1 高',sidStart:'2026-12-05',
  created:'2026-12-01',updated:'2026-12-02',logs:[],projectDocs:[doc]};
const endpoint='/api/project-memory?id=1',index=endpoint+'&view=extracts&document=meeting';
async function setup(t,first=doc){
  const db=openDatabase(':memory:');t.after(()=>db.close());
  const record={...base,projectDocs:[first]};
  const query=(sql,...params)=>db.prepare(sql).bind(...params).all().results;
  async function call(path,body,status=200,actor=owner){
    const url=new URL(path,'https://test.example');
    url.searchParams.set('company','default');
    const req=new Request(url,{method:body?'POST':'GET',headers:{'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
    const res=await workbenchApi(req,db,{},'',actor);
    const data=await res.json();
    if(status===null)return res.status;
    assert.equal(res.status,status,JSON.stringify(data).slice(0,300));return data;
  }
  const set=(revision,v)=>call('/api/workspace',{revision,changes:[{c:'demands',k:'1',v}]});
  await set(0,record);
  await call('/api/team-access',{revision:0,operation:{type:'saveMember',id:admin.subject,subject:admin.subject,
    displayName:'负责人乙',roleId:'system:admin',demandIds:[],revenueScopes:[],expiresAt:null}});
  const {version}=await call(endpoint);
  const extract=(i=0,change={})=>{
    const c=items(first)[i];
    return {op:'add',eventId:crypto.randomUUID(),text:c.text,kind:c.intent,doc:{id:first.id,version:first.version},
      demandVersion:version,extractLine:c.line,...change};
  };
  return {call,set,query,extract,version,record};
}
test('extract only explicit headings and signposted single lines, ignoring prose, placeholders, quotes, completed items and code',()=>{
  const body=[
    '待办：核对 SID','[ ] 核对分流','## 下一步','- [x] 无须再做',' - [ ] 确认版位',
    '- 确认版位','- 已取消 项目','> 待办：这是引用','~~~md','## 决定','- 这是示例','~~~',
    '    阻塞：缩进代码','## 已确认事项','1. 保持原策略','- 是否需要换组？','- 待补充','## 实验数据',
    '- 消耗 +7.0%','- 已结束','## 待验证','- 暂无','## 进展','已上线','## 阻塞','等待补齐',
    '## 其他','* **决定**：重新对账','阻塞：'+'测'.repeat(501),'参与方说今天卡在沟通','__proto__：原型'].join('\n');
  assert.deepEqual(items({...doc,body}).map(c=>[c.intent,c.line,c.text]),[
    ['follow',1,'核对 SID'],['follow',2,'核对分流'],['follow',5,'确认版位'],
    ['decision',15,'保持原策略'],['hypothesis',16,'是否需要换组？'],
    ['progress',24,'已上线'],['blocker',26,'等待补齐'],['decision',28,'重新对账']]);
  assert.deepEqual(items({...doc,archived:true}),[]);
  assert.deepEqual(items({...doc,version:0}),[]);
  assert.equal(items(doc).length,4);
  for(const assistant of ['company','local'])assert.ok(items({...doc,assistant}).every(c=>c.intent==='hypothesis'));
});
test('document excerpt is authenticated against saved text, source line, type and revision, never writing a demand',async t=>{
  const {call,query,extract,version}=await setup(t);
  const before=await call('/api/workspace');
  assert.deepEqual(await call(index),{version,docVersion:1,items:[]});
  for(const info of [{text:'别的内容'},{kind:'progress'},{extractLine:3},{doc:{id:'foreign',version:1}},{doc:{id:doc.id,version:2}}])
    await call(endpoint,extract(0,info),409);
  for(const info of [{doc:undefined},{extractLine:0},{extractLine:'2'},{origin:{kind:'document'}}])
    await call(endpoint,extract(0,info),400);
  await call(endpoint,extract(2,{kind:'progress'}),409);
  const action=extract();
  const {item:n}=await call(endpoint,action);
  assert.equal((await call(endpoint,action)).replayed,true);
  assert.equal(n.segment,null);
  assert.equal(n.recordedSegment,1);
  assert.deepEqual(n.origin,{kind:'document',via:'',docId:'meeting',label:doc.title,intent:'decision',line:2,quote:n.text,at:doc.updated});
  assert.deepEqual((await call(endpoint+'&view=story&origin=document')).items.map(r=>r.id),[n.id]);
  assert.deepEqual((await call(endpoint+'&view=story&origin=agent')).items,[]);
  assert.equal(n.origin.quote,action.text);
  assert.equal(FlowMemory.statusHint(n,'开发中'),'');
  const linked=await call(index);
  assert.deepEqual(linked.items,[{line:2,docVersion:1,version:1,id:n.id,state:'open',kind:'decision'}]);
  assert.doesNotMatch(JSON.stringify(linked),/保持两组|检查分区|负责人乙|周会结论/);
  assert.deepEqual((await call('/api/workspace')).records,before.records);
  assert.doesNotMatch(JSON.stringify(query("SELECT * FROM audit_events WHERE action='project.memory'")),/保持两组|周会结论|meeting/);
  await call(index,null,403,{issuer:'test',subject:'unknown'});
  await call(endpoint+'&view=extracts&document=unknown',null,404);
});

test('multi-line meeting drafts match the saved line parser without interpreting questions, quoted material or operational commands',()=>{
  const lines=['本周决定先不加量','目前卡在权限','我猜和素材有关','下一步找研发核对','状态改为暂停',
    '目前卡在哪里？','我们决定是否放量','卡在权限的问题已解决','决定性因素是分流','下一步怎么做？',
    '有人说目前卡在数据','> 下一步找研发核对','~~~','待办：并非任务','~~~','假设：样本不够','待办：补齐数据'];
  const body=lines.join('\n');
  const drafts=FlowExtract.minutes(body);
  assert.deepEqual(drafts,items({...doc,body}));
  assert.deepEqual(drafts.map(e=>[e.intent,e.line,e.text]),[
    ['decision',1,lines[0]],['blocker',2,lines[1]],['hypothesis',3,lines[2]],['follow',4,lines[3]],
    ['hypothesis',16,'样本不够'],['follow',17,'补齐数据']]);
  for(const content of ['决定：不加量','决定：不加量\n决定：不加量','只有说明\n等待补充','状态改为暂停\n待办：核对进展',
    '待办：测试\n'+'a'.repeat(30001),'我猜链接过期\n> 今天决定暂缓'])
    assert.deepEqual(FlowExtract.minutes(content),[]);
  assert.equal(items({...doc,body,kind:'笔记'}).length,2,'unlabelled lines stay confined to minutes');
  for(const tag of ['> 公司 AI 生成 · 本地演练','> 助理整理 · 请核对'])
    assert.ok(FlowExtract.minutes(tag+'\n'+body).every(n=>n.via&&n.intent==='hypothesis'));
});
test('spoken excerpts must still match the persisted line and intent on the server',async t=>{
  const first={...doc,body:'目前卡在素材审核\n本周决定先不加量\n我猜和素材有关\n下一步找研发核对'};
  const {call,extract,query}=await setup(t,first);
  await call(endpoint,extract(0,{kind:'decision'}),409);
  const res=await call(endpoint,extract(0));
  assert.equal(res.item.kind,'blocker');
  assert.equal(res.item.origin.quote,'目前卡在素材审核');
  assert.equal(res.item.origin.line,1);
  assert.equal((await call(index)).items.length,1);
  assert.equal(query("SELECT COUNT(*) n FROM experiment_seed")[0].n,0);
});
test('capture limits route long notes locally and protect each original command budget',()=>{
  const {capture}=FlowExtract,meeting='决定：保留分组\n'+'核对分区。'.repeat(600)+'\n待办：最后一行';
  for(const chat of [true,false]){
    const limit=chat?1000:2000;
    assert.equal(capture('x'.repeat(limit),{chat}),null);
    assert.equal(capture('x'.repeat(limit+1),{chat}).kind,'document');
    assert.equal(capture('x'.repeat(limit+1),{chat,write:false}).kind,'limit');
    assert.equal(capture('x'.repeat(30000),{chat}).kind,'document');
    assert.equal(capture('x'.repeat(30001),{chat}).kind,'limit');
    assert.equal(capture(meeting,{chat}).clips.at(-1).text,'最后一行');
    assert.equal(capture(meeting,{chat,mode:'ask'}).kind,'limit');
    assert.equal(capture(meeting,{chat,mode:'decision'}).kind,'limit');
    assert.equal(capture('待办：小会',{chat,mode:'minutes'}).kind,'minutes');
    assert.equal(capture('待办：核对策略\n待办：核对版位',{mode:'progress',chat}),null);
  }
});
test('concurrent reviewers, moved lines, newer text, corrections, and withdrawal preserve one active source',async t=>{
  const {call,set,query,record,extract,version}=await setup(t);
  const both=await Promise.all([call(endpoint,extract(1),null),call(endpoint,extract(1),null,admin)]);
  assert.deepEqual(both.slice().sort(),[200,409]);
  const author=both[0]===200?owner:admin;
  assert.equal(query('SELECT * FROM project_memory').length,1);
  const linked=(await call(index,null,200,admin)).items[0];
  const moved=ProjectDocs.put([doc],{...doc,body:'新版本\n'+doc.body},'2026-12-05T10:00:00Z');
  await set(1,{...record,projectDocs:moved});
  const after=await call(index);
  assert.notEqual(version,after.version);
  assert.equal(after.items[0].line,5);assert.equal(after.items[0].docVersion,1);
  const latest=()=>extract(1,{demandVersion:after.version,doc:{id:doc.id,version:2},extractLine:5});
  await call(endpoint,extract(),409);
  await call(endpoint,latest(),409);
  const {item:corrected}=await call(endpoint,{op:'correct',eventId:'correct1',kind:'hypothesis',text:'补充后重新对账',
    id:linked.id,baseVersion:1,demandVersion:after.version},200,author);
  assert.equal(corrected.doc.version,1);assert.equal(corrected.origin.quote,'新用户可能更敏感');
  await call(endpoint,latest(),409);
  await call(endpoint,{op:'withdraw',eventId:'withdraw1',id:linked.id,baseVersion:2,demandVersion:after.version},200,author);
  assert.deepEqual((await call(index)).items,[]);
  await call(endpoint,latest(),200,admin);
  assert.equal((await call(index)).items[0].docVersion,2);
  const revised=ProjectDocs.put(moved,{...moved[0],body:moved[0].body.replace('新用户','老用户')},'2026-12-06T10:00:00Z');
  await set(2,{...record,projectDocs:revised});
  assert.deepEqual((await call(index)).items,[]);
  const fresh=await call(endpoint,extract(1,{demandVersion:(await call(index)).version,
    text:'老用户可能更敏感',doc:{id:doc.id,version:3},extractLine:5}));
  assert.equal(fresh.item.origin.line,5);
});
test('model wording does not turn into a verified decision, an action or a state suggestion',async t=>{
  const {call,extract,version}=await setup(t,{...doc,assistant:'company',body:'## 已确认事项\n项目已暂停\n## 下一步\n调整流量'});
  await call(endpoint,extract(0,{kind:'decision'}),409);
  const n=(await call(endpoint,extract())).item;
  for(const origin of ['agent','document'])
    assert.deepEqual((await call(endpoint+'&view=story&origin='+origin)).items.map(r=>r.id),[n.id]);
  assert.equal(n.kind,'hypothesis');
  assert.equal(FlowMemory.generated(n),true);
  assert.equal(FlowMemory.statusHint(n,'实验中'),'');
  const edit={id:n.id,demandVersion:version,baseVersion:1,op:'correct',eventId:'amendment',text:'先继续观察'};
  await call(endpoint,{...edit,kind:'decision'},422);
  const revised=(await call(endpoint,{...edit,kind:'hypothesis'})).item;
  assert.deepEqual(revised.doc,n.doc);
  assert.equal(revised.origin.quote,n.text);
  const checked=(await call(endpoint,{id:n.id,demandVersion:version,op:'verify',baseVersion:2,eventId:'verify',
    state:'refuted',result:'已核对项目，仍在实验中'})).item;
  assert.equal(checked.state,'refuted');
  assert.match(FlowMemory.sourceName(checked),/公司 AI/);
});
test('an excerpt collected privately does not block or expose a new public review',async t=>{
  const {record,call,set,extract}=await setup(t);
  await set(1,{...record,visibility:'private'});
  const mine=await call(endpoint,extract(0,{demandVersion:(await call(index)).version}));
  assert.equal(mine.item.personal,true);
  await call(index,null,404,admin);
  await set(2,{...record,visibility:'workspace'});
  const view=await call(index,null,200,admin);
  assert.deepEqual(view.items,[]);
  assert.equal(view.matches,undefined);assert.equal((await call(index)).matches,undefined);
  const publicNote=(await call(endpoint,extract(0,{demandVersion:view.version}),200,admin)).item;
  const links=(await call(index,null,200,admin)).items;
  assert.equal(links.length,1);assert.equal(links[0].id,publicNote.id);
  assert.equal((await call(endpoint,null,200,admin)).items.length,1);
});

test('a relocated line needs no review, unlike a changed statement, category or segment',async t=>{
  const {record,call,set,extract}=await setup(t);
  const note=(await call(endpoint,extract(1))).item;
  const moved=ProjectDocs.put([doc],{...doc,body:'补充背景\n'+doc.body},'2026-12-12T12:00:00Z');
  await set(1,{...record,projectDocs:moved});
  const read=async()=> (await call('/api/project-memory?view=attention&ids=1')).projects[0].items;
  const focus=async docs=>ProjectFocus.detect({row:record,docs,notes:await read(),stage:{number:1},today:'2026-12-12'});
  assert.deepEqual(FlowMemory.review(note,moved,1),[]);
  assert.deepEqual(await focus(moved),[]);
  const summary=(await read())[0];
  assert.ok(summary.extract);
  assert.equal(summary.origin,undefined);
  assert.match(FlowExtract.change(note,[{...moved[0],basis:{segment:2}}]).reason,/实验段/);
  const updated=ProjectDocs.put(moved,{...moved[0],body:doc.body.replace('## 待验证','## 阻塞')},'2026-12-13T12:00:00Z');
  await set(2,{...record,projectDocs:updated});
  assert.match(FlowMemory.review(note,updated,1).join(' '),/v3 未找到原摘录/);
  const alerts=await focus(updated);
  assert.deepEqual(alerts.map(x=>x.kind),['source']);
  assert.equal(alerts[0].note.id,note.id);
  assert.match((await focus([]))[0].reason,/原文档不可用/);
  assert.deepEqual((await call(endpoint)).items.map(n=>n.origin.quote),[note.text]);
});

test('versioned local links stay internal and text limits match follow-ups and notes',()=>{
  const link='#projects/12/docs/meeting_5/v13';
  assert.match(ProjectDocs.markdown('[来源]('+link+')'),/href="#projects\/12\/docs\/meeting_5\/v13"/);
  for(const suffix of ['/v0','/v1/x','/v3?x','/v1"onclick="test','/v-1']){
    assert.doesNotMatch(ProjectDocs.markdown('[来源](#projects/12/docs/meeting_5'+suffix+')'),/<a /);
  }
  for(const length of [500,501,2000,2001]){
    const sample={...doc,body:'待办：'+'示'.repeat(length)};
    assert.equal(items(sample).length,+(length<=2000));
    assert.equal(items({...sample,assistant:'local'}).length,+(length<=500));
  }
});

test('exact wording is a hint, keeps stage, case and meaningful numbers, never treats corrections or withdrawn text as current',()=>{
  const n={id:'entry1',version:1,kind:'progress',state:'open',seq:1,text:'SID-A  消耗 +2.0%。',segment:1};
  const other={...n,id:'other',seq:2,segment:2,origin:{kind:'message'}};
  const find=FlowMatches.index([n,other,{...n,id:'private',personal:true,seq:4}]);
  assert.equal(find(n.kind,' SID-A  消耗 +2.0% ',1).id,n.id);
  assert.equal(find(n.kind,n.text,2).source,'群消息');
  assert.equal(find(n.kind,n.text,3).segment,2);
  for(const text of ['SID-A  消耗 -2.0%','SID-a  消耗 +2.0%','SID-A 消耗 +2.0%','SID-A  消耗 +20%','SID-A  消耗 +2.0','SID-A  消耗 +2.0%?'])
    assert.equal(find(n.kind,text,1),null,text);
  assert.equal(find('hypothesis',n.text,1),null);
  assert.equal(FlowMatches.index([n,{...n,version:2,seq:3,text:'更新了结论'}])(n.kind,n.text,1),null);
  assert.equal(FlowMatches.index([n,{...n,version:2,seq:3,state:'withdrawn'}])(n.kind,n.text,1),null);
  assert.equal(FlowMatches.index([n],true)(n.kind,n.text,1),null);
});
test('document hints link a visible current edition, do not include other note bodies, do not block a deliberate second source',async t=>{
  const {call,extract,version}=await setup(t);
  const add={op:'add',eventId:'same-note',demandVersion:version,kind:'decision',text:items(doc)[0].text+'。',via:'chat'};
  const a=(await call(endpoint,add)).item;
  await call(endpoint,{...add,eventId:'different-kind',kind:'hypothesis'});
  const result=await call(index,null,200,admin);
  assert.deepEqual(result.items,[]);
  assert.deepEqual(result.matches,[{line:2,related:{id:a.id,version:1,at:a.at,state:'open',kind:a.kind,segment:1,source:'对话手记'}}]);
  assert.doesNotMatch(JSON.stringify(result),/保持两组|qa-owner|eventId|actor|payload/);
  const change={id:a.id,baseVersion:1,demandVersion:version};
  await call(endpoint,{...change,eventId:'fix-note',op:'correct',text:'调整讨论时间',kind:add.kind});
  assert.equal((await call(index)).matches,undefined);
  await call(endpoint,{...change,baseVersion:2,eventId:'restore-note',op:'correct',text:add.text,kind:add.kind});
  assert.equal((await call(index)).matches[0].related.version,3);
  const saved=(await call(endpoint,extract(),200,admin)).item;
  const linked=await call(index);
  assert.equal(linked.matches,undefined);assert.equal(linked.items[0].id,saved.id);
  await call(endpoint,{...change,id:saved.id,eventId:'withdraw-excerpt',op:'withdraw'},200,admin);
  assert.equal((await call(index)).matches[0].related.id,a.id);
  await call(endpoint,{...change,eventId:'withdraw-note',op:'withdraw',baseVersion:3});
  assert.equal((await call(index)).matches,undefined);
});

test('a new decision leaves the previous excerpt attached to its own edition, never reactivates it from the same document',async t=>{
  const {call,extract,version,record,set}=await setup(t);
  const original=(await call(endpoint,extract())).item;
  const replace={op:'supersede',id:original.id,baseVersion:1,eventId:'change-direction',demandVersion:version,text:'继续观察两天'};
  const next=(await call(endpoint,replace)).item;
  assert.equal(next.doc,null);assert.equal(next.origin,undefined);
  assert.equal(next.kind,'decision');assert.equal(next.segment,1);
  assert.doesNotMatch(JSON.stringify(next),/周会|保持两组|会议/);
  const page=await call(index);
  assert.deepEqual(page.items,[{line:2,id:original.id,kind:'decision',state:'open',version:1,docVersion:1,replacedBy:2}]);
  await call(endpoint,extract(),409,admin);
  const moved=ProjectDocs.put([doc],{...doc,body:'更新纪要\n'+doc.body},'2026-12-20T12:00:00Z');
  await set(1,{...record,projectDocs:moved});
  const updated=await call(index);
  assert.equal(updated.items[0].line,3);assert.equal(updated.items[0].version,1);
  await call(endpoint,extract(0,{demandVersion:updated.version,doc:{id:doc.id,version:2},extractLine:3}),409,admin);
  const history=(await call(endpoint+'&view=story')).items;
  assert.equal(history[1].origin.docId,doc.id);assert.equal(history[1].replacedBy,2);
  assert.equal(history[0].origin,undefined);assert.equal(history[0].text,next.text);
});

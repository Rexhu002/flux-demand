import test from 'node:test';
import assert from 'node:assert/strict';
import '../dist/memory-model.js';
import '../dist/memory-recovery.js';
import '../dist/memory-evidence.js';
import '../dist/memory-story.js';
import '../dist/project-journal.js';
import '../dist/project-resolution.js';

const model=FlowMemory,app=ProjectResolution,project={id:1001,title:'推荐卡排序'};
const b={id:'note-1',mine:true,segment:2,personal:false,state:'open',kind:'blocker',version:1,
  text:'卡在点击回传延迟',at:'2026-12-21T06:00:00.000Z',seq:1};
const solution='点击回传延迟已解决，数据已补齐';

test('the question, database filters and local answer agree on open, negative, positive and mixed reviews',()=>{
  const notes=['open','refuted','supported'].map((state,i)=>({...b,id:String(i),kind:'hypothesis',state,text:'方案 '+i}));
  const records=FlowEvidence.gather({row:project,notes});
  for(const [state,questions] of Object.entries({
    open:['还有哪些没验证？','哪些假设还没复核过？','待验证的想法','哪些假设未被验证？'],
    refuted:['哪些假设没有得到支持？','哪些假设未获支持？','哪些假设没被支持？','哪些假设被证伪？'],
    supported:['哪些假设获支持？','哪些假设有证据支持？','哪些假设得到支持？'],
    reviewed:['复核过哪些假设？','有哪些假设已复核？','这些假设有没有得到支持？','已复核假设中哪些支持、哪些未获支持？']
  })){
    for(const words of questions){
      const q='第 2 段'+words;
      assert.deepEqual(FlowEvidence.noteFilter(q),{kind:'hypothesis',state,segment:2},words);
      const answer=FlowEvidence.answer(q,{row:project,records});
      assert.deepEqual(answer.lines.map(n=>n.item.state).sort(),state==='reviewed'?['refuted','supported']:[state],words);
    }
  }
  assert.equal(FlowEvidence.noteFilter('如流中有哪些待确认的建议？'),undefined);
  assert.deepEqual(FlowEvidence.noteFilter('第 2 段还有哪些阻塞？'),{kind:'blocker',state:'open',segment:2});
  assert.deepEqual(FlowEvidence.noteFilter('现在的决定是什么？'),{kind:'decision'});
});

test('unresolved, resolved and a question about a specific topic consult the appropriate review records',()=>{
  const records=[b,{...b,id:'later',state:'resolved',result:'权限已开通',text:'签名权限延迟',segment:3},
    {...b,id:'hidden',state:'withdrawn',text:'签名权限延迟'}].map(item=>({item,text:item.text,title:'阻塞'}));
  for(const [question,keys] of [
    ['还有哪些未解决的阻塞？',[b.id]],['还有哪些没处理的卡点',[b.id]],['如何解决阻塞？',[b.id]],
    ['之前的阻塞是怎么解决的',['later']],['已解决的阻塞有哪些',['later']],['第2段已经解决的阻塞有哪些？',[]],
    ['签名权限的阻塞解决了吗',['later']],['签名权限恢复了么',['later']],['点击回传解决了吗？',[b.id]],
    ['第 3 段的「点击回传」阻塞解决了吗？',[]],['「合同」的阻塞解决了没',[]],
    ['所有阻塞',[b.id,'later']],['阻塞解决了吗',[b.id,'later']]
  ]){
    const response=FlowEvidence.answer(question,{records,row:project});
    assert.deepEqual(response.lines.map(r=>r.item.id),keys,question);
    if(question!=='所有阻塞')assert.equal(FlowMemory.classify(question),'ask',question);
  }
});

test('recovery is optional and is not inferred from open questions, partial fixes, future plans or negative statements',()=>{
  for(const t of [solution,'点击回传已经恢复','点击回传故障修复了','权限已开通','已解除接口阻塞','今天解决了回传阻塞']){
    assert.ok(app.recovery(t),t);assert.equal(model.classify(t),'progress',t);
    assert.deepEqual(ProjectJournal.candidate(t,project),{kind:'progress',text:t});
  }
  for(const t of ['点击回传已经恢复了？','点击回传恢复了吗','已修复了吗。','点击回传可能已经恢复','已解决部分报错',
    '已恢复，不过还需核对','卡在点击回传','没有解决','昨天以为权限开通了','没恢复','之前说已经修复了但还在复现',
    '点击回传未恢复','预计今天解决了就能上线','如果恢复了记得告诉我','请帮我看看恢复了吗','下周应该已经解决了',
    '解决了什么问题','不能说已经解决了','没有解决了的记录','我怀疑点击回传已经恢复','好像修好了','上次已解决这次又卡住',
    '点击回传已解决，但今天又失败','明天已修复后就可以上线','等点击回传恢复了再看','假如回传修复了','之前回传已经恢复，现在仍有异常']){
    assert.equal(app.recovery(t),false,t);
  }
  assert.equal(ProjectJournal.candidate('点击回传已恢复，需求状态改为暂停',project,false,true),null);
  assert.equal(ProjectJournal.candidate('记进展 点击回传已恢复，需求状态改为暂停',project,false,true).kind,'progress');
});
test('link suggestions require ownership, a current open version, a common topic and compatible visibility and stage',()=>{
  const alt={...b,id:'two',seq:5,text:'目前卡在点击权限'};
  const all=[{...b,id:'three',seq:8,segment:1},{...b,id:'four',mine:false},{...b,id:'five',personal:true},
    {...b,id:'six',state:'resolved'},{...b,id:'seven',text:'数据还没好，卡在导出'},{...b,id:'eight',kind:'hypothesis'},
    {...b,id:'nine',text:'回传时间待核实',segment:null},b,alt];
  assert.deepEqual(app.candidates(all,solution,2,false).map(n=>n.id),[b.id,alt.id,'nine']);
  assert.deepEqual(app.candidates(all,solution,2,true).map(n=>n.id),['five']);
  assert.deepEqual(app.candidates(all,solution,null,false).map(n=>n.id),['nine']);
  assert.deepEqual(app.candidates([b,{...b,state:'withdrawn',version:2,seq:2}],solution,2,false),[]);
  assert.deepEqual(app.candidates(all,'数据问题已经解决了',2,false),[]);
  assert.deepEqual(app.candidates([{...b,text:'卡在 ROI 分母'}],'roi 异常已解决',2,false).map(n=>n.id),[b.id]);
  assert.deepEqual(app.candidates([{...b,text:'卡在 Q123 查询'}],'Q124 已修复',2,false),[]);
});
test('explicit matching resolution is one guarded revision, preserving source and clearing the chat tag on reopen',()=>{
  const fields={eventId:'mark',demandVersion:'a'};
  const check=x=>model.command({...fields,...x});
  const meta={author:'owner',at:'2026-12-22T10:13:27.222Z',segment:2,personal:false};
  const origin={kind:'message',at:b.at,label:'渠道 A'},record={...b,origin};
  const action=app.command(record,solution,true);
  const saved=model.evolve(record,check(action),meta);
  assert.equal(saved.id,b.id);assert.equal(saved.version,2);assert.equal(saved.state,'resolved');
  assert.deepEqual(saved.origin,origin);assert.equal(saved.text,b.text);assert.equal(saved.result,solution);
  assert.equal(saved.verificationVia,'chat');assert.equal(saved.via,undefined);
  assert.equal(model.sourceName(saved),'群消息');assert.equal(b.state,'open');
  for(const tag of ['message','chat'])assert.equal(FlowStory.select([{item:saved}],{origin:tag}).length,1);
  const reverted=model.evolve(saved,check({op:'reopen',id:b.id,baseVersion:2}),meta);
  assert.equal(reverted.verificationVia,undefined);assert.equal(reverted.state,'open');
  for(const wrong of [{...action,state:'supported'},{...action,via:'agent'},{...action,result:''},{...action,via:null},
    {...action,doc:{id:'doc',version:1}},{...action,verificationVia:'chat'},{...action,op:'withdraw'}])assert.throws(()=>check(wrong));
  for(const wrong of [saved,{...record,kind:'decision'},{...record,personal:true},{...record,version:2}]){
    assert.throws(()=>model.evolve(wrong,check(action),meta),e=>e.status===409);
  }
});

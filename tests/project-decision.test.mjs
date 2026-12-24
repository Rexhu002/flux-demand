import test from 'node:test';
import assert from 'node:assert/strict';
import '../dist/memory-matches.js';
import '../dist/memory-model.js';
import '../dist/project-decision.js';
const n={id:'choice',kind:'decision',version:1,text:'延后发布',state:'open',mine:true,segment:1,personal:false,seq:3};
const {candidates,command}=ProjectDecision;

test('only visible, owned, current decisions can be chosen, including earlier segments',()=>{
  for(const change of [{mine:false},{personal:true},{state:'withdrawn'},{replacedBy:2},{kind:'hypothesis'},
    {kind:'progress'},{origin:{kind:'agent'}},{origin:{kind:'document',via:'company'}},{id:'bad.id'},{version:0}]){
    assert.deepEqual(candidates([{...n,...change}]),[]);
  }
  const newOne={...n,id:'new',seq:5,segment:2};
  assert.deepEqual(candidates([n,n,newOne]),[newOne,n]);
  assert.deepEqual(candidates([n,{...n,state:'withdrawn',version:2}]),[]);
  const personal={...n,personal:true};
  assert.deepEqual(candidates([n,personal].reverse(),true),[personal]);
  const many=Array.from({length:16},(_,i)=>({...n,id:'entry'+i,seq:i}));
  assert.deepEqual(candidates(many),many.slice(-12).reverse());
});

test('a replacement takes the current segment, links the preceding edition and never inherits its source',()=>{
  const old={...n,origin:{kind:'message'},doc:{id:'doc',version:3},created:'2026-01-01',by:'owner'};
  const text='决定再观察三天',reason='完整日增加后重看';
  const c=command(old,text,reason,true);
  assert.deepEqual(c,{op:'supersede',id:'choice',baseVersion:1,text,reason,via:'chat'});
  assert.deepEqual(command(n,text),{op:'supersede',id:'choice',baseVersion:1,text});
  assert.throws(()=>command(n,n.text+'。'),/新旧决定/);
  assert.throws(()=>command({...n,mine:false},text),/请选择/);
  const args={...c,demandVersion:'r2',eventId:'e'};
  const context={segment:2,at:'2026-01-02',author:'owner',personal:false,docs:[]};
  const next=FlowMemory.evolve(old,FlowMemory.command(args),context);
  assert.equal(next.op,'supersede');
  assert.equal(next.segment,2);assert.equal(next.version,2);
  assert.equal(next.doc,null);assert.equal(next.origin,undefined);assert.equal(next.via,'chat');
  assert.equal(FlowMemory.sourceName(next),'对话手记');
  assert.deepEqual(next.previousDecision,{version:1,segment:1});
  assert.throws(()=>FlowMemory.command({...args,doc:old.doc}),/记录方式/);
  assert.throws(()=>FlowMemory.command({...args,via:'message'}),/记录方式/);
  assert.throws(()=>FlowMemory.evolve(next,FlowMemory.command(args),context),{status:409});
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,symlink,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PassThrough} from 'node:stream';
import {desk} from '../adapters/workspace/desk.mjs';

import {workbenchApi} from '../server/member-access.mjs';
import {historyFixture,owner,project,doc} from './history-fixture.mjs';
import {experiment,day} from './review-fixture.mjs';

function terminal(answer,service){
  const calls=[],input=new PassThrough(),out=[];
  input.isTTY=answer!==undefined;
  const output=new PassThrough();
  output.isTTY=input.isTTY;
  output.on('data',s=>{
    out.push(String(s));
    if(s.includes('输入 SAVE')||s.includes('输入 SEND'))setImmediate(()=>input.write((Array.isArray(answer)?answer.shift():answer)+'\n'));
  });
  const env={FLOWDESK_DESK_ORIGIN:'http://127.0.0.1:8080',FLOWDESK_DESK_PASSWORD:'example',FLOWDESK_DESK_COMPANY:'lab'};
  async function fetcher(url,init){
    const body=init.body&&JSON.parse(init.body);
    calls.push({url,init,body});
    if(service)return service(url,init);
    if(body?.op==='preview')return Response.json({preview:{id:'plan',version:2,title:'方案',body:'调整后\x1b[2J\u202e',
      diff:{line:1,removedLines:1,addedLines:1,removed:'原文',added:'调整后'}},approval:{id:'example-only'}});
    if(body?.op==='apply')return Response.json({ok:true,id:'plan',version:2});
    if(url.pathname.endsWith('analysis'))return Response.json({markdown:'## 配对日\n2 日'});
    if(url.searchParams.get('view')==='document')return Response.json({document:{kind:'方案',text:'当前正文'}});
    return Response.json({items:[{id:'plan',title:'模拟方案',version:1}]});
  }
  return {env,calls,text:()=>out.join(''),run:(...args)=>desk(args,{env,input,output,fetcher})};
}
async function files(t){
  const dir=await mkdtemp(join(tmpdir(),'desk-'));
  t.after(()=>rm(dir,{force:true,recursive:true}));
  const md=join(dir,'plan.md'),json=join(dir,'selection.json');
  await writeFile(md,'## 实验\n新策略');
  await writeFile(json,'{"metric":"ctr"}');
  return {md,json};
}

test('personal desk uses the SDK and pins one origin and company for discovery, reading and analysis',async t=>{
  const h=terminal(),{json}=await files(t);
  await h.run('projects','模拟');
  await h.run('prds','7');
  await h.run('read','7','plan');
  await h.run('analyze','7',json);
  const {calls}=h;
  assert.equal(calls[3].url.searchParams.get('version'),'1');
  assert.deepEqual(calls[4].body,{projectId:7,selection:{metric:'ctr'}});
  for(const {url,init} of calls){
    assert.equal(url.origin,h.env.FLOWDESK_DESK_ORIGIN);
    assert.equal(url.searchParams.get('company'),'lab');
    assert.equal(init.redirect,'error');
    assert.equal(init.headers.authorization,'Basic '+Buffer.from('owner:example').toString('base64'));
  }
  assert.match(h.text(),/模拟方案[\s\S]*当前正文[\s\S]*配对日/);
  assert.doesNotMatch(h.text(),/example|Basic/);
});

test('all desk writes default to preview, never print the approval, and pass references instead of model output',async t=>{
  const h=terminal(),{md,json}=await files(t);
  await h.run('create','7','策略',md);
  await h.run('edit','7','plan','1',md);
  await h.run('append','7','plan','1',md);
  await h.run('rename','7','plan','1','新标题');
  for(const op of ['restore','archive','unarchive'])await h.run(op,'7','plan','1');
  await h.run('append-analysis','7','plan','1',json);
  await h.run('append-turn','7','plan','1','thread','3');
  const b=h.calls.map(c=>c.body);
  assert.equal(b.length,9);
  assert.ok(b.every(r=>r.op==='preview'&&!r.approval&&!r.confirmed));
  assert.deepEqual(b[0].change,{operation:'create',title:'策略',version:0,body:'## 实验\n新策略'});
  assert.equal(b[1].change.body,b[2].change.text);
  assert.deepEqual(b[7].source,{type:'analysis',selection:{metric:'ctr'}});
  assert.deepEqual(b[8].source,{type:'turn',threadId:'thread',revision:3});
  assert.match(h.text(),/原文[\s\S]*调整后[\s\S]*仅预览/);
  assert.doesNotMatch(h.text(),/example|\x1b|\u202e/);
});

test('desk apply requires a terminal and exact human confirmation after preview',async()=>{
  const args=['archive','7','plan','1','--confirm'];
  const pipe=terminal();
  await assert.rejects(pipe.run(...args),/交互终端/);
  assert.equal(pipe.calls.length,1);
  for(const reply of ['no','SAVE']){
    const h=terminal(reply);
    await h.run(...args);
    assert.equal(h.calls.length,reply==='SAVE'?2:1);
    if(reply==='SAVE'){
      const [preview,apply]=h.calls.map(c=>c.body);
      assert.ok(apply.eventId);
      assert.deepEqual(apply,{...preview,op:'apply',confirmed:true,approval:{id:'example-only'},eventId:apply.eventId});
      assert.match(h.text(),/已保存 plan v2/);
    }
  }
});

test('desk rejects unexpected credentials, remote HTTP, extra switches and invalid files before sending data',async t=>{
  const h=terminal(),{md,json}=await files(t);
  await assert.rejects(h.run('archive','7','plan','1','--yes'));
  await writeFile(json,'not json');
  await assert.rejects(h.run('analyze','7',json));
  await symlink(md,md+'.md');
  await assert.rejects(h.run('edit','7','plan','1',md+'.md'));
  for(const bad of [Buffer.from([255]),Buffer.alloc(100000)]){
    await writeFile(md,bad);
    await assert.rejects(h.run('edit','7','plan','1',md));
  }
  for(const origin of ['http://example.test','https://user@example.test','https://example.test/api','https://example.test?x']){
    h.env.FLOWDESK_DESK_ORIGIN=origin;
    await assert.rejects(h.run('projects'));
  }
  h.env.FLOWDESK_DESK_ORIGIN='https://example.test';
  delete h.env.FLOWDESK_DESK_PASSWORD;
  h.env.FLOWDESK_PROXY_KEY='example';
  await assert.rejects(h.run('projects'));
  assert.equal(h.calls.length,0);
});

test('suggest checks a unique excerpt, requires SEND before any model request and SAVE before a real PRD edit',async t=>{
  const h=await historyFixture(t,{env:{ONE_API_BASE_URL:'https://model.example',ONE_API_KEY:'mock'}});
  const body='未选段落\r\n  观察线索\r\n重复\r\n重复';
  await h.save(project(7,{projectDocs:[{...doc,body}]}));
  const sent=[];
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    sent.push({url,body:init.body});
    return Response.json(url.endsWith('/models')?{data:[{id:'demo'}]}:{choices:[{message:{content:'观察有效线索变化'}}]});
  });
  const openDesk=answer=>{
    const cli=terminal(answer,(url,init)=>workbenchApi(new Request(url,init),h.db,h.env,'',owner));
    cli.env.FLOWDESK_DESK_COMPANY='default';
    return cli;
  };
  const args=['suggest','7','plan','1','2','demo','说清楚观察什么'];
  await assert.rejects(openDesk().run(...args),/交互终端/);
  await assert.rejects(openDesk('SEND').run(...args.with(4,'3')),/唯一/);
  const cancelled=openDesk('no');
  await cancelled.run(...args,'--confirm');
  assert.match(cancelled.text(),/观察线索[\s\S]*输入 SEND/);
  assert.doesNotMatch(cancelled.text(),/未选段落|mock|token/);
  assert.equal(sent.length,0);
  const preview=openDesk('SEND');
  await preview.run(...args);
  assert.equal(sent.length,2);
  assert.match(sent[1].body,/观察线索/);
  assert.doesNotMatch(sent[1].body,/未选段落|重复/);
  assert.match(preview.text(),/观察有效线索变化/);
  assert.equal(preview.calls.filter(c=>c.body?.op==='apply').length,0);
  const saved=openDesk(['SEND','SAVE']);
  await saved.run(...args,'--confirm');
  const apply=saved.calls.at(-1).body;
  assert.equal(apply.op,'apply');
  assert.deepEqual(apply.change,{operation:'replace',id:'plan',version:1,before:'  观察线索'});
  assert.equal(apply.source.type,'turn');
  const {document}=await h.api('/api/workspace-projects?view=document&projectId=7&id=plan&version=2');
  assert.equal(document.text,body.replace('  观察线索','观察有效线索变化'));
  assert.equal(document.assistant,'company');
});

test('a person can discuss filtered and default observations, then separately confirm the answer into a PRD',async t=>{
  const h=await historyFixture(t,{env:{ONE_API_BASE_URL:'https://model.example',ONE_API_KEY:'mock'}});
  await h.save({...experiment({did:false}),projectDocs:[doc]});
  const sent=[];
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    if(init.body)sent.push(JSON.parse(init.body));
    return Response.json(url.endsWith('/models')?{data:[{id:'demo'}]}:{choices:[{message:{content:'核对异常日和样本结构。'}}]});
  });
  const openDesk=answer=>{
    const cli=terminal(answer,(url,init)=>workbenchApi(new Request(url,init),h.db,h.env,'',owner));
    cli.env.FLOWDESK_DESK_COMPANY='default';
    return cli;
  };
  const {json}=await files(t);
  await writeFile(json,JSON.stringify({excluded:[day(6)]}));
  const args=['interpret','1','demo','排除当天影响多大？',json];
  const cancelled=openDesk('no');
  await cancelled.run(...args);
  assert.equal(sent.length,0);
  const cli=openDesk('SEND');
  await cli.run(...args);
  assert.equal(sent.length,1);
  const modelInput=JSON.stringify(sent[0]);
  assert.match(modelInput,/defaultAnalysis/);
  assert.match(modelInput,/selectedCoverage/);
  assert.ok(modelInput.includes(day(6)));
  assert.doesNotMatch(modelInput,/fixture-sid|按素材核对|mock-key/);
  assert.match(cli.text(),/核对异常日和样本结构/);
  assert.equal((await h.api('/api/workspace-prds?projectId=1')).items[0].version,1);
  const {id,revision}=cli.calls.at(-1).body;
  const save=openDesk('SAVE');
  await save.run('append-turn','1','plan','1',id,String(revision+1),'--confirm');
  const {document}=await h.api('/api/workspace-projects?view=document&projectId=1&id=plan&version=2');
  assert.equal(document.assistant,'company');
  assert.match(document.text,/默认范围[\s\S]*探索性筛选[\s\S]*模型解读（待人工核对）/);
  assert.ok(document.text.endsWith('核对异常日和样本结构。'));
  assert.equal(sent.length,1);
});

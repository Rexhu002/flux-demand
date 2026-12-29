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
function personalDesk(h){
  return answer=>{
    const c=terminal(answer,(url,init)=>workbenchApi(new Request(url,init),h.db,h.env,'',owner));
    c.env.FLOWDESK_DESK_COMPANY='default';
    return c;
  };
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

test('desk shows retained versions, a bounded diff and an explicit next-page cursor without making a change',async()=>{
  const h=terminal(undefined,url=>{
    const from={version:2,title:'原方案'},to={version:5,title:'新方案'};
    return Response.json(url.searchParams.get('view')==='versions'?
      {items:[{...to,current:true,assistant:'company'},{...from,current:false}],before:2}:
      {from,to,diff:{line:4,removed:'原句',added:'新句',removedLines:8,addedLines:9,truncated:true}});
  });
  await h.run('versions','7','plan','6');
  await h.run('compare','7','plan','2','5');
  assert.equal(h.calls.length,2);
  assert.ok(h.calls.every(c=>c.init.method==='GET'));
  assert.equal(h.calls[0].url.searchParams.get('before'),'6');
  assert.equal(h.calls[1].url.searchParams.get('from'),'2');
  assert.equal(h.calls[1].url.searchParams.get('to'),'5');
  assert.match(h.text(),/v5\t当前[\s\S]*含公司 AI 内容[\s\S]*v2\t历史[\s\S]*versions 7 plan 2/);
  assert.match(h.text(),/v2 原方案 → v5 新方案[\s\S]*第 4 行[\s\S]*节选[\s\S]*原句[\s\S]*新句/);
});

test('desk requires an explicit version for refresh, and only restores an older revision after confirmation',async()=>{
  const h=terminal('SAVE');
  await assert.rejects(h.run('refresh','7','plan','3'));
  await assert.rejects(h.run('refresh','7','plan','3','4'));
  await assert.rejects(h.run('restore','7','plan','3','3'));
  assert.equal(h.calls.length,0);
  await h.run('restore','7','plan','3','1','--confirm');
  await h.run('restore','7','plan','3');
  await h.run('refresh','7','plan','3','3');
  assert.deepEqual(h.calls.map(c=>c.body.op),['preview','apply','preview','preview']);
  const change={id:'plan',version:3,operation:'restore'};
  assert.deepEqual(h.calls[1].body.change,{...change,priorVersion:1});
  assert.deepEqual(h.calls[2].body.change,change);
  assert.deepEqual(h.calls[3].body.change,{...change,operation:'refresh',priorVersion:3});
  assert.match(h.text(),/按 v1 的内容[\s\S]*输入 SAVE/);
});

test('desk quotes prints a separate refresh preview for each reference without triggering a write',async()=>{
  const selection={segment:1,source:'workspace',method:'ordinary',metric:'cost',placements:['卡片'],excluded:[day(6)]};
  const h=terminal(undefined,()=>Response.json({id:'plan',projectId:7,version:5,
    items:[{version:2,dataVersion:'first',selection},{version:4,dataVersion:'next',selection:{...selection,method:'did'}}]}));
  await h.run('quotes','7','plan');
  assert.equal(h.calls.length,1);
  assert.equal(h.calls[0].url.searchParams.get('view'),'analyses');
  assert.equal(h.calls[0].init.method,'GET');
  assert.match(h.text(),/普通实验[\s\S]*卡片[\s\S]*排除 2025-01-06[\s\S]*refresh 7 plan 5 2[\s\S]*DID[\s\S]*refresh 7 plan 5 4/);
});

test('desk refreshes one selected analysis, compares saved versions and restores an exact older edition',async t=>{
  const h=await historyFixture(t);
  await h.save({...experiment({did:false}),projectDocs:[doc]});
  const openDesk=personalDesk(h);
  const {json}=await files(t);
  await writeFile(json,JSON.stringify({excluded:[day(6)]}));
  await openDesk('SAVE').run('append-analysis','1','plan','1',json,'--confirm');
  const listing=openDesk();
  await listing.run('quotes','1','plan');
  assert.match(listing.text(),/排除 2025-01-06[\s\S]*refresh 1 plan 2 2/);
  const unchanged=openDesk('SAVE');
  await unchanged.run('refresh','1','plan','2','2','--confirm');
  assert.match(unchanged.text(),/已是最新结果/);
  assert.equal(unchanged.calls.length,1);
  assert.equal(unchanged.calls[0].body.op,'preview');
  const [row]=(await h.api('/api/workspace')).records.demands;
  const original=row.projectDocs[0].body;
  row.sidDaily.find(s=>s.date===day(5)&&s.sid===row.experimentArms[1].sid).spend+=6;
  await h.save(row);
  const preview=openDesk(),args=['refresh','1','plan','2','2'];
  await preview.run(...args);
  assert.match(preview.text(),/仅更新来自 v2[\s\S]*仅预览/);
  assert.equal(preview.calls.length,1);
  await openDesk('SAVE').run(...args,'--confirm');
  const history=openDesk();
  await history.run('versions','1','plan');
  await history.run('compare','1','plan','2','3');
  assert.match(history.text(),/v3\t当前[\s\S]*v2\t历史[\s\S]*v1\t历史[\s\S]*新增或替换的正文/);
  const current=async()=>(await h.api('/api/workspace')).records.demands[0].projectDocs[0];
  const updated=await current();
  assert.ok(updated.body.includes(day(6)));
  assert.notEqual(updated.body,original);
  await openDesk('SAVE').run('restore','1','plan','3','1','--confirm');
  const restored=await current();
  assert.equal(restored.version,4);
  assert.equal(restored.body,doc.body);
  const retained=openDesk();
  await retained.run('read','1','plan','2');
  assert.equal(retained.text(),original);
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
  let proposed='观察有效线索变化';
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    sent.push({url,body:init.body});
    return Response.json(url.endsWith('/models')?{data:[{id:'demo'}]}:{choices:[{message:{content:proposed}}]});
  });
  const openDesk=personalDesk(h);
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
  const firstAsk=saved.calls.find(c=>c.body?.op==='ask').body;
  assert.deepEqual(firstAsk.excerpt,{type:'document',projectId:7,id:'plan',version:1,lines:[2]});
  assert.equal(firstAsk.rewrite,undefined);
  proposed='观察每周去重有效线索数';
  const revised=openDesk(['SEND','SAVE']);
  await revised.run(...args.with(3,'2').with(6,'补充周期和去重规则'),'--confirm');
  const secondAsk=revised.calls.find(c=>c.body?.op==='ask').body;
  assert.deepEqual(secondAsk.rewrite,{projectId:7,id:'plan',version:2,line:2});
  assert.equal(secondAsk.excerpt,undefined);
  assert.equal(revised.calls.at(-1).body.change.before,'观察有效线索变化');
  assert.doesNotMatch(sent.at(-1).body,/未选段落|重复/);
  const latest=await h.api('/api/workspace-projects?view=document&projectId=7&id=plan&version=3');
  assert.equal(latest.document.text,body.replace('  观察线索',proposed));
  assert.equal(latest.document.assistant,'company');
});

test('desk can continue editing generated prose without submitting a whole PRD, an analysis snapshot or a fact excerpt',async t=>{
  const h=await historyFixture(t,{env:{ONE_API_BASE_URL:'https://model.example',ONE_API_KEY:'mock'}});
  const lines=['仅本文可见','## 实验分析 · 第 1 段','分析中保留的原句','数据版本 `'+'a'.repeat(64)+'`',
    '  先核对线索','~~~','代码片段','~~~','密码：示例','> 引用段'];
  const body=lines.join('\r\n');
  await h.save(project(7,{projectDocs:[{...doc,body,assistant:'company'}]}));
  const sent=[];
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    if(init.body)sent.push(init.body);
    return Response.json(url.endsWith('/models')?{data:[{id:'demo'}]}:{choices:[{message:{content:'核对有效线索数量'}}]});
  });
  const cli=personalDesk(h);
  const args=['suggest','7','plan','1','5','demo','更具体','--confirm'];
  for(const n of ['3','7','9','10']){
    const blocked=cli('SEND');
    await assert.rejects(blocked.run(...args.with(4,n)),/唯一/);
    assert.ok(blocked.calls.every(c=>c.init.method==='GET'));
  }
  const cancelled=cli('no');
  await cancelled.run(...args);
  assert.match(cancelled.text(),/仅改写第 5 行[\s\S]*先核对线索[\s\S]*输入 SEND/);
  assert.equal(sent.length,0);
  const saved=cli(['SEND','SAVE']);
  await saved.run(...args);
  assert.equal(sent.length,1);
  assert.match(sent[0],/先核对线索/);
  assert.doesNotMatch(sent[0],/仅本文可见|分析中保留的原句|代码片段|密码/);
  const turns=saved.calls.filter(c=>c.body?.model);
  assert.equal(turns.length,2);
  for(const {body:b} of turns){
    assert.equal(b.excerpt,undefined);
    assert.deepEqual(b.rewrite,{projectId:7,id:'plan',version:1,line:5});
  }
  const applied=saved.calls.at(-1).body;
  assert.deepEqual(applied.change,{operation:'replace',id:'plan',version:1,before:'  先核对线索'});
  assert.equal(applied.source.type,'turn');
  const {document}=await h.api('/api/workspace-projects?view=document&projectId=7&id=plan&version=2');
  assert.equal(document.text,body.replace(lines[4],'核对有效线索数量'));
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
  const openDesk=personalDesk(h);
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
  const resumed=openDesk();
  await resumed.run('resume',id);
  assert.match(resumed.text(),/普通实验 · 消耗[\s\S]*默认范围[\s\S]*配对 3\/3 天[\s\S]*探索范围[\s\S]*配对 2\/2 天/);
  assert.doesNotMatch(resumed.text(),/数据或口径已有变化|\[object Object\]/);
  const save=openDesk('SAVE');
  await save.run('append-turn','1','plan','1',id,String(revision+1),'--confirm');
  const {document}=await h.api('/api/workspace-projects?view=document&projectId=1&id=plan&version=2');
  assert.equal(document.assistant,'company');
  assert.match(document.text,/默认范围[\s\S]*探索性筛选[\s\S]*模型解读（待人工核对）/);
  assert.ok(document.text.endsWith('核对异常日和样本结构。'));
  assert.equal(sent.length,1);
});

test('review runs offline against a stored quote and separates model consent from saving only the measurements',async t=>{
  const h=await historyFixture(t,{env:{ONE_API_BASE_URL:'https://model.example',ONE_API_KEY:'mock'}});
  await h.save({...experiment({did:false}),projectDocs:[doc]});
  const cli=personalDesk(h),sent=[];
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    sent.push({url,body:init.body});
    return Response.json(url.endsWith('/models')?{data:[{id:'demo'}]}:{choices:[{message:{content:'这是私人判断'}}]});
  });
  await cli('SAVE').run('append-analysis','1','plan','1','--confirm');
  const load=async()=>(await h.api('/api/workspace')).records.demands[0];
  const row=await load();
  row.sidDaily.find(r=>r.date===day(5)&&r.sid.endsWith('1')).spend+=9;
  await h.save(row);
  const args=['review','1','plan','2','2'],withAI=[...args,'demo','变化是哪些','--confirm'];
  const readonly=cli();
  await readonly.run(...args);
  assert.match(readonly.text(),/原引用[\s\S]*当前结果[\s\S]*\+50\.00%[\s\S]*方案未修改/);
  assert.doesNotMatch(readonly.text(),/按素材核对线索|reviewKey/);
  assert.equal(readonly.text().match(/配对 3\/3 天/g).length,1);
  assert.match(readonly.text(),/以下内容保持不变\n缺少完整的实际入组证据/);
  assert.equal(readonly.text().match(/暂不能判断分流/g).length,1);
  assert.deepEqual(readonly.calls.map(c=>c.init.method),['GET']);
  await assert.rejects(cli().run(...withAI),/交互终端/);
  await cli('no').run(...withAI);
  assert.equal(sent.length,0);
  const paused=cli(['SEND','no']);
  await paused.run(...withAI);
  assert.equal(sent.length,2);
  assert.match(paused.text(),/这是私人判断[\s\S]*输入 SAVE/);
  assert.equal((await load()).projectDocs[0].version,2);
  const commit=cli(['SEND','SAVE']);
  await commit.run(...withAI);
  const key=commit.calls.find(c=>c.body?.op==='ask').body.quoteReview.reviewKey;
  assert.match(key,/^[a-f0-9]{64}$/);
  assert.deepEqual(commit.calls.at(-1).body.change,{operation:'refresh',id:'plan',version:2,priorVersion:2,reviewKey:key});
  const saved=(await load()).projectDocs[0];
  assert.equal(saved.version,3);
  assert.match(saved.body,/按素材核对线索[\s\S]*\+50\.00%/);
  assert.doesNotMatch(saved.body,/这是私人判断|reviewKey/);
});

test('cancel three interpretations then return by project, read current coverage and spot changes to an old answer',async t=>{
  const h=await historyFixture(t,{env:{ONE_API_BASE_URL:'https://model.example',ONE_API_KEY:'mock'}});
  await h.save({...experiment({did:false,last:7}),projectDocs:[doc]});
  const openDesk=personalDesk(h),args=['interpret','1','demo','配对天数够了吗'];
  const gateway=t.mock.method(globalThis,'fetch',async(url,init)=>Response.json(init.body?
    {choices:[{message:{content:'先核对数据'}}]}:{data:[{id:'demo'}]}));
  for(let i=0;i<3;i++){
    const cli=openDesk('no');
    await cli.run(...args);
    assert.match(cli.text(),/未新建会话/);
    assert.deepEqual(cli.calls.map(c=>c.body.op),['preview']);
  }
  assert.equal(gateway.mock.callCount(),0);
  assert.equal(h.select('SELECT * FROM workspace_threads').length,0);
  const cli=openDesk('SEND');
  await cli.run(...args);
  assert.deepEqual(cli.calls.map(c=>c.body.op),['preview','ask']);
  const {id}=cli.calls.at(-1).body;
  const list=openDesk();
  await list.run('sessions','1');
  assert.match(list.text(),new RegExp('实验解读.*resume '+id));
  assert.doesNotMatch(list.text(),/先核对数据|配对天数够了吗/);
  await h.save({...experiment({did:false,last:8,end:8}),projectDocs:[doc]});
  const back=openDesk();
  await back.run('resume',id);
  assert.match(back.text(),/当前核对[\s\S]*配对 4\/4 天[\s\S]*当时依据[\s\S]*数据或口径已有变化[\s\S]*配对 3\/3 天[\s\S]*历史回答[\s\S]*先核对数据/);
  assert.doesNotMatch(back.text(),/fixture-sid|按素材核对|mock-key|dataVersion|armVersion|undefined/);
  assert.equal(gateway.mock.callCount(),2);
  assert.ok([...list.calls,...back.calls].every(c=>c.init.method==='GET'));
});

test('sessions and resume preserve project scope, pinned files, draft and note pagination without writes',async t=>{
  const h=await historyFixture(t),cli=personalDesk(h);
  await h.save(project(1));
  await h.save(project(2));
  const path='/api/workspace-threads',files='/api/workspace-files';
  const {file}=await h.api(files,{op:'save',name:'测试.md',text:'切勿展示正文'},201);
  const {thread:{id}}=await h.api(path,{op:'create',title:'我的\n复核',work:{projectIds:[1],draft:'内部草稿',nextStep:'下周复查',
    documents:[{projectId:1,id:'plan',version:1}],files:[{id:file.id,version:1}]}},201);
  await h.api(path,{op:'create',title:'其他项目',work:{projectIds:[2]}},201);
  await h.api(files,{op:'save',id:file.id,baseVersion:1,name:'测试.md',text:'新正文'},201);
  for(let i=1;i<=21;i++)await h.api(path,{op:'note',id,revision:i,eventId:'t'+i,question:'笔记第'+i+'条'});
  const list=cli();
  await list.run('sessions','1');
  assert.match(list.text(),/我的 复核/);
  assert.doesNotMatch(list.text(),/其他项目|内部草稿|下周复查/);
  const back=cli();
  await back.run('resume',id);
  assert.match(back.text(),/策略方案[\s\S]*已更新至 v2[\s\S]*内部草稿[\s\S]*下周复查[\s\S]*笔记第21条/);
  assert.match(back.text(),new RegExp('resume '+id+' 3'));
  assert.doesNotMatch(back.text(),/笔记第1条|切勿展示正文|新正文|按素材核对/);
  const earlier=cli();
  await earlier.run('resume',id,'3');
  assert.match(earlier.text(),/笔记第1条/);
  assert.doesNotMatch(earlier.text(),/笔记第2条|更早的回合/);
  await assert.rejects(cli('SAVE').run('resume',id,'--confirm'),/只读/);
  await h.api(files,{op:'delete',id:file.id,baseVersion:2});
  const gone=cli();
  await gone.run('resume',id);
  assert.match(gone.text(),/原版本不可用/);
});

test('save-draft previews privately, confirms once and resumes both versions without a model or a PRD',async t=>{
  const h=await historyFixture(t),open=personalDesk(h),row=experiment({did:false});
  await h.save(row);
  const {json,md}=await files(t);
  await writeFile(json,JSON.stringify({excluded:[day(6)]}));
  await writeFile(md,'手写判断，继续观察');
  const preview=open();
  await preview.run('save-draft','1',json,md);
  assert.match(preview.text(),/实验周报[\s\S]*探索性筛选[\s\S]*手写判断[\s\S]*仅预览/);
  const cancel=open('NO');
  await cancel.run('save-draft','1',md,'--confirm');
  assert.match(cancel.text(),/手写判断[\s\S]*已取消/);
  await assert.rejects(open().run('save-draft','1','--confirm'),/交互终端/);
  assert.deepEqual(h.select('SELECT id FROM workspace_threads'),[]);
  const send=open('SAVE');
  await send.run('save-draft','1',json,md,'--confirm');
  assert.equal(send.calls.length,2);
  assert.equal(send.calls.at(-1).body.op,'saveAnalysisDraft');
  const [{id}]=h.select('SELECT id FROM workspace_threads');
  const list=open();
  await list.run('sessions','1');
  assert.match(list.text(),new RegExp('实验周报.*resume '+id));
  assert.doesNotMatch(list.text(),/手写判断/);
  row.sidDaily.at(-1).spend+=9;
  await h.save(row);
  const back=open();
  await back.run('resume',id);
  assert.match(back.text(),/手写判断[\s\S]*当时依据[\s\S]*配对 2\/2 天[\s\S]*同一口径有新数据[\s\S]*未改动原稿/);
  assert.match(back.text(),/\+75\.00%/);
  assert.equal(back.calls.length,1);
  assert.equal(back.calls[0].init.method,'GET');
  assert.equal((await h.api('/api/workspace')).records.demands[0].projectDocs,undefined);
});

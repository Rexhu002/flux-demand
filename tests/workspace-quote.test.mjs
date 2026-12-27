import test from 'node:test';
import assert from 'node:assert/strict';
import {day,experiment,owner,reviewHost} from './review-fixture.mjs';
import {visibilityPrincipal} from '../server/visibility.mjs';
import {readWorkspaceProject} from '../server/workspace-projects.mjs';
import {workspaceReport} from '../server/workspace-report.mjs';
import {planPrd} from '../server/workspace-prd.mjs';
import {analysisBlock,analysisQuoteProof,planAnalysisRefresh,matchesAnalysisBlock} from '../server/workspace-quote.mjs';

const scope={company:'default',principal:visibilityPrincipal(owner),
  actor:{...owner,workAssistant:true,managementRole:globalThis.FlowTeam.superRole}};
const filter={placements:['列表'],groups:['arm-1','arm-3'],excluded:[day(6)]};
async function examples(t,conditions={}){
  const h=reviewHost(t),row=experiment({places:['列表','入口'],arms:3});
  const read=async(selection=conditions)=>workspaceReport(h.db,scope,await readWorkspaceProject(h.db,scope,1),selection);
  await h.save(row);
  const initial=await read(),before=initial.report.markdown,prior=initial.report.analysis.dataVersion;
  const priorProof=await analysisQuoteProof(initial.report,initial.armVersion);
  const sample=row.sidDaily.find(d=>d.sid.endsWith('2')&&d.date===day(5)&&d.placement==='列表');
  sample.spend+=7;
  await h.save(row);
  const latest=await read(),after=latest.report.markdown;
  const refresh=(body=before,current=latest,proof=priorProof)=>planAnalysisRefresh(body,prior,current.report,
    {priorProof:proof,armVersion:current.armVersion});
  return {h,row,read,initial,before,prior,priorProof,latest,after,refresh};
}

test('only the exact selected analysis is refreshed; surrounding Markdown and the prior PRD edition remain verbatim',async t=>{
  const {read,before,prior,priorProof,latest,after,refresh}=await examples(t,filter);
  const other=(await read({method:'ordinary'})).report.markdown;
  const prefix='## 目的\r\n先看线索有效性。\r\n\r\n'+other+'\n\n';
  const suffix='\r\n\r\n### 后续跟进\r\n保留 $1 和 $&。\r\n';
  const body=prefix+before+suffix;
  assert.equal(analysisBlock(body,prior),before);
  const update=await refresh(body);
  assert.notEqual(before,after);
  assert.equal(update.before,before);
  assert.equal(update.after,after);
  assert.notEqual(update.proof,priorProof);
  assert.equal(update.proof,await analysisQuoteProof(latest.report,latest.armVersion));
  assert.doesNotMatch(update.proof,/fixture-sid|列表|策略|SELECT|实验/);
  const at='2026-12-22T09:20:00Z',id='prd';
  const {docs}=planPrd([],{operation:'create',id,version:0,title:'复核',body},{at});
  const next=planPrd(docs,{operation:'replace',id,version:1,before:update.before,after:update.after},{at});
  assert.equal(next.preview.body,prefix+after+suffix);
  assert.equal(next.docs[0].previous.body,body);
  assert.equal(analysisBlock(next.preview.body,prior),null);
  assert.equal(analysisBlock(next.preview.body,latest.report.analysis.dataVersion),after);
});

test('a unique block requires complete boundaries, no duplicated version marker and no code fence',async t=>{
  const {before,prior,refresh}=await examples(t);
  const malformed=[null,'无引用',before.slice(2),before+' 行内说明',before+'\n\n'+before,
    '   ```md\n'+before+'\n```','~~~md\n'+before+'\n~~~',before.replace('### 默认范围','改写标题'),
    before.replace('核对日','查数日'),before.replace('### 默认范围','### 默认范围\n## 项目小结')];
  for(const body of malformed){
    assert.equal(analysisBlock(body,prior),null);
    await assert.rejects(refresh(body),{status:409});
  }
  assert.equal(analysisBlock(before,'invalid'),null);
  await assert.rejects(planAnalysisRefresh(before,'invalid',null),{status:400});
});

test('no proof, user modifications, interpreted sections and duplicate or unchanged results cannot update the quote',async t=>{
  const {initial,before,prior,priorProof,latest,after,refresh}=await examples(t);
  assert.match(priorProof,/^analysis-v1:[a-f0-9]{64}:[a-f0-9]{64}:[a-f0-9]{64}$/);
  await assert.rejects(planAnalysisRefresh(before,prior,latest.report,{armVersion:latest.armVersion}),{status:409});
  await assert.rejects(refresh(before,latest,priorProof.replace(prior,'0'.repeat(64))),/留存依据/);
  await assert.rejects(refresh(before.replace('0.00','1.17')),/已修改/);
  await assert.rejects(refresh(before.replace('数据版本','这是我的个人判断。\n数据版本')),/已修改/);
  await assert.rejects(refresh(before+'\n\n### 模型解读（待人工核对）\n不可沿用。'),/模型解读/);
  await assert.rejects(refresh(before+'\n\n### 临时笔记\n\n### AI 解读'),/模型解读/);
  await assert.rejects(refresh(before+'\n\n'+after),/重复引用/);
  await assert.rejects(refresh(before,initial),/已是最新/);
  const modified={...initial.report,markdown:before+'\n\n### 模型解读（待人工核对）'};
  await assert.rejects(analysisQuoteProof(modified,initial.armVersion),{status:409});
});

test('a valid new result cannot replace another segment, configuration, metric, method, placement, group or calendar',async t=>{
  const {h,row,read,before,refresh}=await examples(t,filter);
  for(const change of [{metric:'ctr'},{method:'ordinary'},{groups:['arm-1','arm-2']},{placements:['入口']},
    {excluded:[day(7)]},{start:day(2),through:day(7)}]){
    await assert.rejects(refresh(before,await read({...filter,...change})),/范围已变化/);
  }
  await assert.rejects(refresh(before,await read({})),/范围已变化/);
  await h.save({...row,experimentArms:row.experimentArms.map((a,i)=>({...a,share:[50,25,25][i]}))});
  await assert.rejects(refresh(before,await read()),/范围已变化/);
  const other=await read();
  const different={...other.report,selection:{...other.report.selection,segment:2}};
  await assert.rejects(analysisQuoteProof(different,other.armVersion),{status:409});
});

test('only complete paired evidence may replace a quote, even if a current result has different numbers',async t=>{
  const {h,row,read,before,refresh}=await examples(t);
  await h.save({...row,sidDaily:row.sidDaily.filter(d=>d.date!==day(7))});
  const gap=await read();
  assert.equal(gap.report.analysis.summary,null);
  await assert.rejects(refresh(before,gap),/完整分析/);
});

test('listing a quote requires the retained body digest, a unique literal block and no attached interpretation',async t=>{
  const {initial,before,priorProof,after}=await examples(t);
  assert.equal(await matchesAnalysisBlock('## 说明\n'+before+'\n\n## 其他记录\n内容',priorProof),true);
  const interpreted=before+'\n\n### 模型解读（待人工核对）\n原结论';
  for(const invalid of [interpreted,before+'\n'+before,before.replace('0.00','0.17'),after,null])
    assert.equal(await matchesAnalysisBlock(invalid,priorProof),false);
  for(const invalid of [null,{},'analysis-v1',priorProof+'x',priorProof.slice(0,-1)])
    assert.equal(await matchesAnalysisBlock(before,invalid),false);
  const revision=projectVersion=>({...initial.report,projectVersion,
    markdown:before.replace('项目版本 '+initial.report.projectVersion,'项目版本 '+projectVersion)});
  for(const projectVersion of ['r5','原有版本 / 二','r'.repeat(80)]){
    const report=revision(projectVersion);
    const proof=await analysisQuoteProof(report,initial.armVersion);
    assert.equal(await matchesAnalysisBlock(report.markdown,proof),true);
  }
  for(const projectVersion of ['','   ','r2\n# 插入内容','a'.repeat(81)])
    await assert.rejects(analysisQuoteProof(revision(projectVersion),initial.armVersion),{status:409});
});

test('a new complete Beijing day advances a rolling window without changing its configured scope',async t=>{
  const h=reviewHost(t);
  await h.save(experiment({did:false}));
  const project=await readWorkspaceProject(h.db,scope,1),original=Date.now;
  try{
    Date.now=()=>Date.parse(day(7)+'T10:00:00+08:00');
    const a=await workspaceReport(h.db,scope,project);
    const priorProof=await analysisQuoteProof(a.report,a.armVersion);
    Date.now=()=>Date.parse(day(8)+'T10:00:00+08:00');
    const b=await workspaceReport(h.db,scope,project,a.report.selection,true);
    const next=await planAnalysisRefresh(a.report.markdown,a.report.analysis.dataVersion,b.report,
      {priorProof,armVersion:b.armVersion});
    assert.match(next.before,/配对 2\/2 天/);
    assert.match(next.after,/配对 3\/3 天/);
  }finally{Date.now=original;}
});

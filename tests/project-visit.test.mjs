import test from 'node:test';
import assert from 'node:assert/strict';
import '../dist/project-docs.js';
import '../dist/memory-model.js';
import '../dist/memory-story.js';
import '../dist/memory-evidence.js';
import '../dist/project-reading.js';
import '../dist/project-recent.js';
import '../dist/project-recall.js';
import '../dist/project-period.js';
import '../dist/project-visit.js';

const V=ProjectVisit,day='2026-12-25',at=day+'T02:00:00.000Z';
const row={id:12,created:'2026-12-20',title:'只用于当前会话的标题',state:'开发中',planStart:'2026-12-22'};
const entry={id:'item',kind:'progress',op:'add',version:1,seq:1,text:'未送达文档的任务',state:'open',at};
const page={version:'v2',items:[entry],heads:[],cutoff:1};
const material={docs:[],refs:[],feedback:[],stage:null};
const view=V.scope(row,page,material);
const point=ProjectReading.create(row,view,at);

test('an automatic overview comparison is distinct from the explicit reading bookmark and recent remarks',()=>{
  for(const s of ['上次打开后有哪些变化？','上次打开项目后有什么进展','和我上次进来相比都有哪些新变化？',
    '上次打开概览以后有什么变动','上次打开有什么进展？','自从我上次打开这个项目后有哪些更新','上次打开后新增了什么']){
    assert.equal(V.question(s),true,s);
    assert.equal(ProjectPeriod.request(s),'上次打开',s);
    assert.equal(FlowMemory.classify(s),'ask',s);
  }
  for(const s of ['上次阅读后有什么变化？','上次查看有哪些变化','上次打开后调整排期','上次打开后实验变了',
    '上次打开后有变化，已和研发核对','周四会议说过上次打开后有什么变化？'])
    assert.equal(V.question(s),false,s);
  assert.doesNotMatch(JSON.stringify(point),/未送达|标题|开发中|"item"|未排期|尚未关联|2026-12-22/);
  const same=V.build(row,page,view,point,day);
  assert.equal(same.lines.length,0);
  assert.match(same.notice,/没有变化/);
});

test('show the actual registered change and a single changed edition, never reconstruct withdrawn or private text',()=>{
  const row2={...row,state:'实验中',planEnd:'2026-12-26'};
  const changed={...page,items:[{...entry,op:'correct',version:2,seq:2,text:'已完成一次复核'},
    {...entry,id:'hidden',seq:3,personal:true,text:'私人内容'}],cutoff:3};
  const v=V.scope(row2,changed,{...material,stage:{number:2,start:'2026-12-24'}});
  const result=V.build(row2,changed,v,point,day);
  assert.match(result.notice,/项目状态、研发排期、实验分段有变动.*1 条记录/);
  assert.equal(result.lines.length,4);
  assert.deepEqual(result.lines.map(r=>r.text),['实验中','2026-12-22 至 2026-12-26','第 2 段 · SID 切换 2026-12-24','已完成一次复核']);
  assert.equal(result.lines.at(-1).source.version,2);assert.match(result.lines.at(-1).title,/有更新/);
  assert.doesNotMatch(JSON.stringify(result),/私人内容|未送达|开发中/);
  const next={...page,items:[],cutoff:4};
  const gone=V.build(row,next,V.scope(row,next,material),point,day);
  assert.equal(gone.lines.length,0);assert.match(gone.notice,/1 条现在不可见/);
  const partial=V.build(row,next,V.scope(row,{...next,next:12},material),point,day);
  assert.doesNotMatch(partial.notice,/现在不可见|已撤回/);assert.match(partial.notice,/只对照/);
});

test('a snapshot holds only bounded hashes, and page continuations reject changes to the original basis',()=>{
  const changed={...page,items:Array.from({length:90},(_,i)=>({...entry,id:'new'+i,text:'待复核'+i,seq:i+2}))};
  const v=V.scope(row,changed,material);
  const clipped=ProjectReading.create(row,v);
  assert.equal(clipped.partial,true);assert.equal(clipped.items.length,63);
  const result=V.build(row,changed,v,point,day);
  const more=ProjectPeriod.move('下一页',result);
  const next=V.build(row,changed,v,point,day,more.cursor);
  assert.equal(next.lines.length,6);assert.equal(next.lines[0].source.id,'new83');
  const stale=V.build(row,changed,v,clipped,day,more.cursor);
  assert.equal(stale.lines.length,0);assert.match(stale.title,/有变化/);
  assert.doesNotMatch(JSON.stringify([clipped,more]),/待复核|new83/);
});

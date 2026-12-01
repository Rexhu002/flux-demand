import test from 'node:test';
import assert from 'node:assert/strict';
import {openDatabase} from '../server/sqlite.mjs';
import {workspaceApi} from '../server/api.mjs';
import {auditResponse} from '../server/activity-access.mjs';

const me={issuer:'company',subject:'one',owner:true},colleague={issuer:'company',subject:'two',owner:true};
const date='2026-12-01',at=date+'T01:00:00.000Z';
const row={id:1042,title:'私人想法',state:'待排期',owner:'同名',cat:'广告体验',priority:'P1 高',created:at,updated:at,logs:[]};
const feedback={id:'meeting',meetingDate:date,meeting:'',dueDate:'',owner:'',status:'待跟进',text:'关联的私密反馈',updates:[],createdAt:at,updatedAt:at,demandId:row.id};
const change=(c,v,k=String(v.id))=>({c,k,v});
function workspace(db,actor,body){
  return workspaceApi(new Request('https://work.test/api/workspace',body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{}),db,'',actor);
}
const snapshot=async(db,actor)=>(await workspace(db,actor)).json();
const write=(db,actor,revision,changes)=>workspace(db,actor,{revision,changes});
const audit=(db,actor)=>auditResponse(new Request('https://work.test/api/audit?demand=1042'),db,'default',{actor});
test('visibility is bound to a verified account across workspace, linked records, audit, edits and reshare',async()=>{
  const db=openDatabase(':memory:');
  try{
    assert.equal((await write(db,me,0,[change('demands',row),change('feedback',feedback)])).status,200);
    const locked={...row,visibility:'private'};
    assert.equal((await write(db,colleague,1,[change('demands',locked)])).status,403);
    assert.equal((await write(db,me,1,[change('demands',locked)])).status,200);
    for(const actor of [colleague,{...me,issuer:'different'},null]){
      const s=await snapshot(db,actor);
      assert.deepEqual(s.records.demands,[]);assert.deepEqual(s.records.feedback,[]);
      assert(s.access.demandPrivacy.nextId>row.id);
      assert.equal((await audit(db,actor)).status,403);
      for(const edit of [change('demands',row),change('demands',null,String(row.id)),change('feedback',{...feedback,demandId:null}),change('feedback',null,feedback.id)]){
        assert.equal((await write(db,actor,2,[edit])).status,403);
      }
    }
    assert.equal((await snapshot(db,me)).records.demands[0].visibility,'private');
    assert.equal((await audit(db,me)).status,200);
    assert.equal((await write(db,me,2,[change('demands',{...row,title:'旧客户端保存'})])).status,200);
    assert.equal((await snapshot(db,me)).records.demands[0].visibility,'private');
    assert.equal((await write(db,me,3,[change('demands',{...row,visibility:'workspace'})])).status,200);
    assert.equal((await snapshot(db,colleague)).records.feedback[0].id,feedback.id);
    assert.deepEqual((await snapshot(db,colleague)).access.demandPrivacy.editableIds,[]);
  }finally{db.close();}
});
test('private backup restores bind to the importing identity and protect deleted demand history',async()=>{
  const db=openDatabase(':memory:');
  try{
    const job=(actor,action,rest={})=>workspace(db,actor,{restore:{action,id:'c'.repeat(64),...rest}});
    assert.equal((await job(me,'begin',{revision:0,parts:1})).status,200);
    assert.equal((await job(colleague,'part',{index:0,changes:[change('demands',row)]})).status,404);
    assert.equal((await job(me,'part',{index:0,changes:[change('demands',{...row,visibility:'private'})]})).status,200);
    assert.equal((await job(colleague,'commit')).status,404);
    assert.equal((await job(me,'commit')).status,200);
    assert.equal((await snapshot(db,me)).records.demands.length,1);
    assert.deepEqual((await snapshot(db,colleague)).records.demands,[]);
    assert.equal((await write(db,me,1,[change('demands',null,String(row.id))])).status,200);
    assert.equal((await audit(db,colleague)).status,403);
    assert.equal((await write(db,colleague,2,[change('demands',row)])).status,403);
    assert((await snapshot(db,me)).access.demandPrivacy.nextId>row.id);
  }finally{db.close();}
});
test('old reports with identifiable demand references are isolated when a demand goes private',async()=>{
  const db=openDatabase(':memory:');
  try{
    const report={id:'meeting',mode:'standup',scope:'全部',start:date,end:date,sinceAt:null,observedThroughAt:at,savedAt:at};
    for(const [i,fields] of [{markdown:'## 私人想法\n旧日会'},{markdown:'### AD-1042 进展'},{markdown:'旧标题',demandIds:[1042]},{markdown:'无关需求'}].entries()){
      assert((await workspace(db,me,{appendReport:{...report,...fields,id:'draft-'+i}})).ok);
    }
    assert((await write(db,me,0,[change('demands',{...row,visibility:'private'})])).ok);
    assert.equal((await snapshot(db,me)).records.reportHistory.length,4);
    assert.deepEqual((await snapshot(db,colleague)).records.reportHistory.map(r=>r.id),['draft-3']);
    assert((await write(db,me,1,[change('demands',{...row,title:'改过的标题',visibility:'private'})])).ok);
    assert((await write(db,me,2,[change('demands',null,String(row.id))])).ok);
    assert.deepEqual((await snapshot(db,colleague)).records.reportHistory.map(r=>r.id),['draft-3']);
  }finally{db.close();}
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openDatabase} from '../server/sqlite.mjs';
import {workspaceApi} from '../server/api.mjs';
const req=(db,patch)=>workspaceApi(new Request('http://local/api/workspace',patch?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(patch)}:{}),db);
test('SQLite restart, experiment history, atomic migration, stale and invalid changes',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'flowdesk-')),file=join(dir,'db.sqlite');
  let db=openDatabase(file);
  try{
    assert.equal((await (await req(db)).json()).revision,0);
    const demand={id:9,title:'测试需求',owner:'陈',state:'实验中',cat:'广告体验',priority:'P1 高',created:'2026-01-01',updated:'2026-01-02',logs:[],segmentHistory:[{sid:'original',dailyMeasurements:[{control:4}]}]};
    demand.experimentArms=[{role:'control',name:'基线',sid:'A',strategy:'线上策略'},{role:'treatment',name:'策略一',sid:'B',strategy:'变更排序'}];
    const revenue={date:'2026-11-20',scene:'直播间',revenue:25,opportunities:100,filled:70,impressions:50};
    const tool={id:'test',name:'查询',url:'https://example.org'};
    const changes=[{c:'demands',k:'9',v:demand},{c:'revenue',k:JSON.stringify([revenue.date,revenue.scene]),v:revenue},{c:'tools',k:'test',v:tool}];
    assert.equal((await req(db,{revision:0,changes})).status,200);
    db.close();db=openDatabase(file);
    const initial=await (await req(db)).json();
    assert.deepEqual(initial.records,{demands:[demand],revenue:[revenue],tools:[tool],boardViews:[],reportHistory:[],assistantItems:[],feedback:[]});
    const duplicate=demand.experimentArms.map(a=>({...a,sid:'A'}));
    assert.equal((await req(db,{revision:1,changes:[{c:'demands',k:'9',v:{...demand,experimentArms:duplicate}}]})).status,400);
    const deletion={c:'tools',k:'test',v:null};
    assert.equal((await req(db,{revision:0,changes:[deletion]})).status,409);
    assert.equal((await req(db,{revision:1,changes:[deletion,{c:'demands',k:'9',v:{}}]})).status,400);
    assert.deepEqual(await (await req(db)).json(),initial);
    assert.equal((await req(db,{revision:1,changes:[deletion]})).status,200);
    assert.deepEqual((await (await req(db)).json()).records.tools,[]);
  }finally{db.close();rmSync(dir,{recursive:true,force:true});}
});

test('API rejects future experiment facts atomically and allows an unrelated edit to a legacy record',async()=>{
  const db=openDatabase(':memory:');
  try{
    const demand={id:12,title:'测试',owner:'产品',state:'开发中',cat:'广告体验',priority:'P1 高',created:'2026-01-01',updated:'2026-01-02',logs:[]};
    const sample={date:'2999-02-01',control:1,treatment:2},value={...demand,dailyMeasurements:[sample]};
    const changes=[{c:'tools',k:'link',v:{id:'link',name:'资料',url:'https://example.org'}},{c:'demands',k:'12',v:value}];
    assert.equal((await req(db,{revision:0,changes})).status,400);
    assert.equal((await (await req(db)).json()).revision,0);
    await db.batch([db.prepare('INSERT INTO workspace_records(collection,record_id,payload) VALUES(?,?,?)').bind('demands','12',JSON.stringify(value))]);
    assert.equal((await req(db,{revision:0,changes:[{c:'demands',k:'12',v:{...value,title:'新标题'}}]})).status,200);
    assert.equal((await req(db,{revision:1,changes:[{c:'demands',k:'12',v:{...value,dailyMeasurements:[{...sample,treatment:3}]}}]})).status,400);
  }finally{db.close();}
});

test('SQLite saves same-day experiment records from different placements and rejects conflicting placement keys',async()=>{
  const db=openDatabase(':memory:');
  try{
    const sample={date:'2025-10-02',metric:'消耗',unit:'元',experimentId:'E',placement:'信息流',control:30,treatment:31};
    const row={id:17,title:'版位实验',owner:'产品',state:'实验中',cat:'广告体验',priority:'P1 高',created:'2025-10-01',updated:'2025-10-03',logs:[]};
    const changes=samples=>[{c:'demands',k:'17',v:{...row,dailyMeasurements:samples}}];
    const distinct=[sample,{...sample,placement:'详情页',control:50}];
    assert.equal((await req(db,{revision:0,changes:changes(distinct)})).status,200);
    assert.equal((await req(db,{revision:1,changes:changes([...distinct,{...sample,treatment:99}])})).status,400);
    const workspace=await (await req(db)).json();
    assert.equal(workspace.revision,1);
    assert.deepEqual(workspace.records.demands[0].dailyMeasurements,distinct);
  }finally{db.close();}
});

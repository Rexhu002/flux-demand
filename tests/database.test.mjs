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

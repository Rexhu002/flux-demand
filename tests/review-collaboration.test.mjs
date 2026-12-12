import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const database = readFileSync(new URL('../dist/database.js', import.meta.url), 'utf8');
function setup() {
  const requests = [], replies = [];
  const context = vm.createContext({
    Blob, companyId:'default', demoMode:false, usesLocalTeam:()=>false, document:{addEventListener(){}},
    activityUuid:()=>String(requests.length+1), view:{nav:'需求池'}, rankPool:x=>x, readDemands:JSON.parse,
    fetch:async (url, init)=>{
      requests.push({url,body: init.body && JSON.parse(init.body),headers:init.headers});
      return replies.shift();
    }, rows:[],
  });
  vm.runInContext(database+'\nglobalThis.getState=()=>workspaceState;globalThis.setState=s=>{workspaceState=s};', context);
  const demand={id:1, title:'原稿',rank:1};
  const state = (row,version=1) => ({revision:version, projection:'work', records:{demands:[row]},access:{demandVersions:{1:'r'+version}}});
  context.setState(state(demand));
  const reply=(data,status=200)=>({ok:status<400,status,json:async()=>data});
  return {context, requests, replies, state, demand, reply};
}

test('a concurrent report link survives a user edit and triggers only one retry', async ()=>{
  const {context,requests,replies,state,demand,reply}=setup();
  const edited = {...demand,title:'新版'};
  const reportReferences=[{id:'abc'}];
  replies.push(reply({error:'该需求已被更新，请刷新后重试'},409),reply(state({...demand, reportReferences},2)),
    reply({revision:3,demandVersion:'r3'}),reply(state({...edited,reportReferences},3)));
  await context.writeCollections({demands:[edited]});
  assert.equal(requests.length,4);
  assert.equal(requests[2].body.demandVersion,'r2');
  assert.deepEqual(requests[2].body.changes[0].v,{...edited,reportReferences});
  assert.deepEqual(context.getState().records.demands,[{...edited, reportReferences}]);
});

test('a concurrent user edit remains a conflict', async ()=>{
  const {context,requests,replies,state,demand,reply}=setup();
  replies.push(reply({error:'该需求已被更新，请刷新后重试'},409), reply(state({...demand,title:'同事的版本'},2)));
  await assert.rejects(context.writeCollections({demands:[{...demand,title:'新版'}]}), {status:409});
  assert.equal(requests.length,2);
  assert.equal(context.getState().revision,1);
});

test('import preparing Hive datasets cannot drop an intervening local save', async ()=>{
  const {context,requests,replies,state,demand,reply}=setup();
  const concurrent={id:2,title:'导入期间新增',rank:2};
  const restoreCatalog=async ()=>{
    replies.push(reply({revision:2}));
    await context.writeCollections({demands:[demand,concurrent]});
  };
  await assert.rejects(context.mergeBackup({demands:[{id:3,title:'备份',rank:3}],revenue:[],tools:[]},restoreCatalog),/工作区刚有修改/);
  assert.equal(requests.length,1);
  assert.equal(context.getState().revision,2);
  assert.deepEqual(context.getState().records.demands,[demand,concurrent]);
});

test('a delayed report read cannot replace another company history at the same revision', async ()=>{
  const {context,requests,replies,state,demand,reply}=setup();
  const other=state({...demand,title:'另一公司'});
  other.records.reportHistory=[{id:'other'}];
  const source=state(demand);
  source.records.reportHistory=[{id:'source'}];
  replies.push(reply(source));
  const restore=context.mergeBackup({demands:[],tools:[],revenue:[],reportHistory:[]});
  context.companyId='another';
  context.setState(other);
  await assert.rejects(restore,/工作区已更新/);
  assert.equal(requests.length,1);
  assert.deepEqual(other.records.reportHistory,[{id:'other'}]);
});

test('a pending save blocks the import before any Hive definitions are restored', async ()=>{
  const {context,requests,replies,demand,reply}=setup();
  let restored=false;
  replies.push(reply({revision:2}));
  const save=context.writeCollections({demands:[{...demand,title:'新标题'}]});
  const restore=context.mergeBackup({demands:[],tools:[],revenue:[]},async ()=>{restored=true;});
  await assert.rejects(restore,/正在保存/);
  await save;
  assert.equal(requests.length,1);
  assert.equal(restored,false);
});

test('an unchanged workspace imports new records and retains existing ones', async ()=>{
  const {context,requests,replies,demand,reply}=setup();
  const added={id:2,title:'来自备份',rank:2};
  context.render=context.toast=()=>{};
  replies.push(reply({revision:2}));
  await context.mergeBackup({demands:[added],tools:[],revenue:[]},async ()=>{});
  assert.deepEqual(requests[0].body,{revision:1,changes:[{c:'demands',k:'2',v:added}],origin:'backup'});
  assert.deepEqual(Array.from(context.getState().records.demands),[demand,added]);
});

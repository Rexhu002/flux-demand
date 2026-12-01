import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import vm from 'node:vm';
import {openDatabase} from '../server/sqlite.mjs';
import {workbenchApi} from '../server/member-access.mjs';

const owner={issuer:'test',subject:'owner',owner:true};
const env={FLOWDESK_MEMBERS:JSON.stringify([{subject:'lead',companyId:'default',role:'executive',workstreams:['推荐广告']}])};
const file=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
const row=(adType1,workstreamId,revenue)=>({date:'2026-11-21',scene:'信息流',...(adType1?{adType1}:{}),
  ...(workstreamId?{workstreamId}:{}),revenue,impressions:revenue*10});
const photo=row('图片','推荐广告',100),video=row('视频','推荐广告',200),other=row('图片','品牌广告',20);
const legacyKey=value=>JSON.stringify([value.date,value.scene]);
const change=(v,k=legacyKey(v))=>({c:'revenue',k,v});
const fileData=(...records)=>({schemaVersion:1,currency:'CNY',timezone:'Asia/Shanghai',records});
function api(db,body,actor=owner,path='/api/workspace'){
  const options=body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{};
  return workbenchApi(new Request('https://work.test'+path,options),db,env,'',actor);
}
async function app(db){
  const ctx=vm.createContext({Blob,crypto,console,companyId:'default',demoMode:false,rows:[],activityUuid:()=>crypto.randomUUID(),
    document:{addEventListener(){},querySelector(){return null;}},rankPool:x=>x,readDemands:JSON.parse,render(){},toast(){},
    fetch:(path,options)=>api(db,options.body&&JSON.parse(options.body),owner,path)});
  for(const name of ['database.js','revenue.js'])vm.runInContext(file('dist/'+name),ctx);
  await vm.runInContext('workspaceRequest().then(state=>{workspaceState=state;})',ctx);
  return ctx;
}

test('revenue import preserves dimensions, executive grants and independent updates across file and backup',async()=>{
  const db=openDatabase(':memory:');
  try{
    const ctx=await app(db);
    await ctx.importRevenue(fileData(photo,video,other));
    await ctx.importRevenue(fileData({...photo,revenue:110}));
    const {records}=await (await api(db)).json();
    assert.equal(records.revenue.length,3);
    assert.equal(records.revenue.reduce((sum,r)=>sum+r.revenue,0),330);
    const granted=await (await api(db,null,{issuer:'test',subject:'lead'})).json();
    assert.deepEqual(granted.records.revenue,[{date:photo.date,revenue:310}]);
    await assert.rejects(ctx.importRevenue(fileData(photo,photo)),/明细重复/);
    const backup={demands:[],tools:[],revenue:records.revenue};
    await ctx.mergeBackup(backup);
    await assert.rejects(ctx.mergeBackup({...backup,revenue:[photo]}),/冲突/);
    const before=(await (await api(db)).json()).revision;
    assert.equal((await api(db,{revision:before,origin:'backup',changes:[change(photo)]})).status,409);
    assert.equal((await (await api(db)).json()).records.revenue.length,3);
  }finally{db.close();}
});

test('legacy totals and overlapping detail require an explicit atomic partition replacement',async()=>{
  const db=openDatabase(':memory:');
  try{
    const ctx=await app(db);
    const old=row('','',300),elsewhere={...old,scene:'详情页',revenue:99};
    await ctx.importRevenue(fileData(old,elsewhere));
    await assert.rejects(ctx.importRevenue(fileData(photo,video)),/维度|重叠/);
    assert.equal((await (await api(db)).json()).revision,1);
    await ctx.importRevenue(fileData(photo,video),{replacePartitions:true});
    let {records}=await (await api(db)).json();
    assert.equal(records.revenue.length,3);
    assert.equal(records.revenue.reduce((sum,r)=>sum+r.revenue,0),399);
    await assert.rejects(ctx.importRevenue(fileData(old)),/重叠/);
    await assert.rejects(ctx.importRevenue(fileData(row('','推荐广告',350),photo),{replacePartitions:true}),/重叠/);
    assert.equal((await (await api(db)).json()).revision,2);
    await ctx.importRevenue(fileData(old),{replacePartitions:true});
    records=(await (await api(db)).json()).records;
    assert.deepEqual(records.revenue.map(r=>r.revenue).sort((a,b)=>a-b),[99,300]);
  }finally{db.close();}
});

test('migration rekeys existing scoped facts without changing payloads, per-company grants, or record versions',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'flow-revenue-')),filename=join(dir,'revenue.sqlite');
  const directory=new URL('../drizzle/',import.meta.url);
  try{
    const before=new DatabaseSync(filename);
    before.exec('CREATE TABLE schema_migrations(name TEXT PRIMARY KEY)');
    for(const name of readdirSync(directory).filter(name=>name.endsWith('.sql')&&name<'0012').sort()){
      before.exec(readFileSync(new URL(name,directory),'utf8'));
      before.prepare('INSERT INTO schema_migrations VALUES(?)').run(name);
    }
    before.prepare('INSERT INTO workspace_records VALUES(?,?,?,?)').run('revenue',legacyKey(photo),JSON.stringify(photo),'r17');
    before.prepare('INSERT INTO company_records VALUES(?,?,?,?,?)').run('branch','revenue',legacyKey(other),JSON.stringify(other),'r3');
    before.close();
    const db=openDatabase(filename);
    try{
      for(const [table,value,version] of [['workspace_records',photo,'r17'],['company_records',other,'r3']]){
        const {results:[record]}=db.prepare('SELECT * FROM '+table+" WHERE collection='revenue'").all();
        assert.deepEqual(JSON.parse(record.record_id),[value.date,value.scene,value.adType1,value.workstreamId]);
        assert.deepEqual(JSON.parse(record.payload),value);assert.equal(record.record_version,version);
      }
      assert.equal((await api(db,{revision:0,changes:[change({...photo,revenue:120}),change(video)]})).status,200);
      assert.deepEqual((await (await api(db)).json()).records.revenue.map(r=>r.revenue).sort((a,b)=>a-b),[120,200]);
    }finally{db.close();}
  }finally{rmSync(dir,{force:true,recursive:true});}
});

test('staged backups accept legacy revenue keys and fail atomically on overlapping history',async()=>{
  const db=openDatabase(':memory:');
  try{
    const restore=async(index,revision,rows)=>{
      const id=String(index).repeat(64);
      const call=(action,rest={})=>api(db,{restore:{id,action,...rest}});
      assert.equal((await call('begin',{revision,parts:1})).status,200);
      assert.equal((await call('part',{index:0,changes:rows})).status,200);
      return call('commit');
    };
    assert.equal((await restore(1,0,[change(photo),change(video)])).status,200);
    assert.equal((await restore(2,1,[change(photo)])).status,200);
    const otherDay=change({...photo,date:'2026-11-20'});
    assert.equal((await restore(3,2,[otherDay,change(row('','',300))])).status,409);
    const {records,revision}=await (await api(db)).json();
    assert.equal(revision,2);
    assert.deepEqual(records.revenue.map(r=>r.revenue).sort((a,b)=>a-b),[100,200]);
  }finally{db.close();}
});

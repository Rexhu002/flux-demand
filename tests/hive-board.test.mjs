import assert from 'node:assert/strict';
import test from 'node:test';
import {openDatabase} from '../server/sqlite.mjs';
import {hiveBoardApi} from '../server/hive-board.mjs';
import {workbenchApi} from '../server/member-access.mjs';
test('company Hive table registration, scoped catalog, aggregate read and configuration failures',async t=>{
  const db=openDatabase(':memory:');t.after(()=>db.close());
  const connection={url:'https://trino.test',catalog:'hive',schemas:['ads']};
  const env={FLOWDESK_HIVE_CONNECTIONS:JSON.stringify({default:connection,other:connection})};
  const schema=[['dt','varchar'],['placement','varchar'],['cost','double']];
  const def={action:'create',name:'版位消耗',table:'ads.daily',date:'dt',format:'compact',dimensions:['placement'],metrics:[{field:'cost',agg:'avg'}]};
  const fetcher=async(url,opts)=>{
    assert.equal(new URL(url).origin,connection.url);
    if(opts.body?.startsWith('SHOW COLUMNS'))return Response.json({data:schema});
    if(opts.method==='POST'){
      assert.match(opts.body,/sum\("cost"\), count\("cost"\)/);
      assert.match(opts.body,/BETWEEN '20261201' AND '20261202'/);
      return Response.json({nextUri:connection.url+'/next'});
    }
    return Response.json({data:[['20261201','推荐',32,4],['20261202','推荐',12,1]]});
  };
  function req(body){return new Request('https://local/api/hive-board',body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});}
  const run=(body,company='default')=>hiveBoardApi(req(body),db,env,company,fetcher);
  assert.equal((await workbenchApi(req(),db,env,'',null)).status,401);
  assert.equal((await workbenchApi(req(),db,env,'',{issuer:'local',subject:'reader'})).status,403);
  assert.equal((await run({...def,table:'noaccess.daily'})).status,400);
  assert.equal((await run({...def,metrics:[{field:'placement',agg:'avg'}]})).status,400);
  const saved=await (await run(def)).json();assert.match(saved.id,/^hive-/);
  const compare={action:'compare',id:saved.id,revision:saved.revision,day:'2026-12-01',field:'cost',definition:{...def,table:'ads.replacement'}};
  const compareRead=async(_,opts)=>Response.json({data:opts.body.startsWith('SHOW')?schema:
    [['20261201',opts.body.includes('replacement')?0:36,3]]});
  const response=await hiveBoardApi(req(compare),db,env,'default',compareRead);
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{day:compare.day,field:'cost',agg:'avg',before:12,after:0});
  assert.equal((await run({...compare,revision:999})).status,409);
  assert.equal((await run(compare,'other')).status,404);
  assert.equal((await run(def)).status,409);
  const catalog=await (await run()).json();assert.deepEqual(catalog.datasets,[saved]);
  const query={action:'read',id:saved.id,start:'2026-12-01',end:'2026-12-02'};
  assert.equal((await run({...query,ops:{missing:'max'}})).status,400);
  assert.equal((await run({...query,ops:{cost:'unknown'}})).status,400);
  const overridden=await hiveBoardApi(req({...query,ops:{cost:'max'}}),db,env,'default',async(url,opts)=>{
    assert.match(opts.body,/max\("cost"\), count\("cost"\)/);
    return Response.json({data:[['20261201','推荐',12,3]]});
  });
  assert.equal(overridden.status,200);
  assert.equal((await run(query,'other')).status,404);
  assert.deepEqual((await (await run(query)).json()).rows[0],{date:'2026-12-01',dims:['推荐'],metrics:[[32,4]]});
  assert.equal((await run({...query,end:'bad'})).status,400);
  assert.equal((await hiveBoardApi(req(query),db,{},'default')).status,503);
});

test('editing keeps legacy board field IDs and restore preserves the board across independent databases',async t=>{
  const source=openDatabase(':memory:'),target=openDatabase(':memory:');
  t.after(()=>{source.close();target.close();});
  const env={FLOWDESK_HIVE_CONNECTIONS:JSON.stringify({default:{url:'https://trino.test',catalog:'hive',schemas:['ads']}})};
  const schema=[['dt','date'],['placement','varchar'],['device','varchar'],['views','bigint'],['cost','double']];
  const run=(db,body)=>hiveBoardApi(new Request('https://site/api/hive-board',body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{}),db,env,'default',
    async(_,o)=>Response.json({data:o.body.startsWith('SHOW')?schema:[['2026-12-01','phone','feed',500,1,28,1]]}));
  const old={id:'hive-'+crypto.randomUUID(),name:'旧看板',date:'dt',format:'iso',dimensions:['placement'],metrics:[{field:'cost',agg:'sum'}],table:'ads.old'};
  source.batch([source.prepare('INSERT INTO hive_board_datasets VALUES(?,?,?,?)').bind('default',old.id,old.name,JSON.stringify(old))]);
  const edit={...old,action:'update',dimensions:['device','placement'],metrics:[{field:'views',agg:'sum'},...old.metrics],labels:{cost:'消耗'},units:{cost:'元'}};
  const updated=await (await run(source,edit)).json();
  assert.deepEqual(updated.keys,{device:'df_device',placement:'d0',views:'mf_views',cost:'m0'});
  assert.equal((await run(source,edit)).status,409);
  const migrated={...HiveFields.portable(updated),table:'ads.new'};
  const importBody={action:'restore',datasets:[migrated]};
  assert.equal((await run(target,importBody)).status,200);
  assert.equal((await run(target,importBody)).status,200);
  const restored=(await (await run(target)).json()).datasets[0];
  assert.equal(restored.id,old.id);assert.deepEqual(restored.keys,updated.keys);
  assert.equal(restored.labels.cost,'消耗');assert.equal(restored.units.cost,'元');
  const read=await (await run(target,{action:'read',start:'2026-12-01',end:'2026-12-01',id:old.id})).json();
  assert.deepEqual(read.rows[0].metrics[restored.metrics.findIndex(m=>m.field==='cost')],[28,1]);
  const extra={...migrated,id:'hive-'+crypto.randomUUID(),name:'新增'};
  assert.equal((await run(target,{action:'restore',datasets:[extra,{...migrated,metrics:[{field:'cost',agg:'min'}]}]})).status,409);
  assert.equal((await (await run(target)).json()).datasets.length,1);
});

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
  assert.equal((await run(def)).status,409);
  const catalog=await (await run()).json();assert.deepEqual(catalog.datasets,[saved]);
  const query={action:'read',id:saved.id,start:'2026-12-01',end:'2026-12-02'};
  assert.equal((await run(query,'other')).status,404);
  assert.deepEqual((await (await run(query)).json()).rows[0],{date:'2026-12-01',dims:['推荐'],metrics:[[32,4]]});
  assert.equal((await run({...query,end:'bad'})).status,400);
  assert.equal((await hiveBoardApi(req(query),db,{},'default')).status,503);
});

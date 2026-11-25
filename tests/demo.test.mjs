import test from 'node:test';
import assert from 'node:assert/strict';
import {demoApi} from '../server/demo.mjs';
test('mock Hive and Agent use the same partition, filters and previous period',async()=>{
  const asOf='2025-04-20',base='http://local/api/demo/';
  const hive=await demoApi(new URL(base+'hive?asOf='+asOf),'GET').json();
  assert.ok(hive.experiment.some(r=>r.dt===asOf&&r.sid==='B2'&&r.spend_yuan===0));
  assert.ok(!hive.experiment.some(r=>r.dt===asOf&&r.sid==='C'));
  assert.ok(hive.experiment.some(r=>r.dt<hive.switchDate&&r.sid==='B1'));
  const params=new URLSearchParams({asOf,metric:'revenue',start:asOf,end:asOf,priorStart:'2025-04-13',priorEnd:'2025-04-13',scene:'周边推荐卡',adType:'详情页'});
  const response=()=>demoApi(new URL(base+'agent?'+params),'GET').json();
  const result=await response();
  const value=hive.operating.find(r=>r.dt===asOf&&r.scene==='周边推荐卡').income_yuan;
  assert.ok(result.summary.includes(value.toLocaleString('zh-CN')+' 元'));assert.ok(result.findings.some(s=>s.includes(hive.batch)));
  params.set('adType','激励视频');assert.ok((await response()).summary.includes('缺少模拟分区'));
  assert.equal(demoApi(new URL(base+'hive'),'POST').status,405);
});

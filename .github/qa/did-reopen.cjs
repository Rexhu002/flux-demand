// Only the isolated test database sees these writes. Browser traffic is read-only.
const assert=require('node:assert/strict');
module.exports=async function verifyReopen({page,db,env,site,capture}){
  const {workbenchApi}=await import('../../server/member-access.mjs');
  const {tickExperimentSources}=await import('../../server/experiment-sources.mjs');
  const {mockExperimentResult}=await import('../../scripts/mock-experiment-source.mjs');
  env.FLOWDESK_EXPERIMENT_SOURCES=JSON.stringify({default:[
    {id:'test',label:'模拟数仓',url:'http://127.0.0.1:9099/v1/experiment-data/query',token:'fixture-only'}
  ]});
  const post=async(path,body)=>{
    const req=new Request(site+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const res=await workbenchApi(req,db,env,'',{issuer:'sites',subject:'qa-owner',owner:true});
    assert.equal(res.status,200,await res.text());
  };
  const places=['入口卡','结果页'],cut='2025-02-05',end='2025-02-14',through='2025-02-10',start='2025-02-02';
  const w={start,intervention:cut,end,baselineScope:'same-sids'};
  const key=JSON.stringify([true,'arm-1','arm-3']);
  const ref={id:'review',date:'2025-02-11',at:'2025-02-11T00:00:00.000Z',segment:1,source:'external',method:'did',
    basis:'overview',windowSpec:{...w,end:through},period:{range:'overview',start,through},places,
    observation:key,analysisMetric:'cost',action:'',owner:'',review:'',result:'',meeting:true,week:true,
    lines:['DID 概览 · 所选版位按日合计 · 空转期截至 2025-02-04 · 生效日 '+cut,
      '实验 C 对比 对照 · 消耗 · 干预前 3 天 / 后 5 天 · 推算日均 300 元 · 实验日均 240 元 · 净变化 -60 元 · 相对净变化 -20%']};
  const row={id:52,title:'多版位引用复核',cat:'流量策略',priority:'P1 高',state:'实验中',owner:'',created:start,updated:end,logs:[],
    placements:places,sidStart:cut,expStart:'2025-02-06',expEnd:end,reportReferences:[ref],
    didWindows:[{...w,experimentId:'',metric:'消耗',unit:'元'}],
    experimentArms:['对照','实验 B','实验 C'].map((name,i)=>({name,role:i?'treatment':'control',sid:'mock-'+i,strategy:name}))};
  await post('/api/workspace',{revision:0,changes:[{c:'demands',k:String(row.id),v:row}]});
  await post('/api/experiment-data?view=settings',{source:'test'});
  await tickExperimentSources(db,env,async(_,init)=>{
    const result=mockExperimentResult(JSON.parse(init.body),end,'groups');
    for(const {date,placements} of result.days){
      for(const [place,{groups}] of Object.entries(placements)){
        const value=place===places[0]?100:200;
        groups['arm-1'].spend=value;
        groups['arm-2'].spend=value*1.2;
        // Later data would reverse the result if the frozen end were lost.
        groups['arm-3'].spend=value*(date<cut?1:date<=through?0.8:2);
      }
    }
    return Response.json(result);
  },Date.now()+60000);
  await page.goto(site+'/#experiments/52/1?source=external&method=did&ref=review&at='+encodeURIComponent(ref.at));
  const comparison=page.locator('reference-comparison');
  const center=el=>el.scrollIntoView({block:'center',behavior:'instant'});
  await comparison.evaluate(center);
  await comparison.getByText('与引用时一致').waitFor();
  const stack=page.locator('#exp-content .placement-report-stack:not([hidden])');
  // The watcher intentionally does not read while this panel is offscreen.
  await stack.evaluate(el=>el.scrollIntoView({block:'start'}));
  const overview=stack.locator('segment-overview');
  const selected=overview.locator('[data-report-focus]');
  await selected.waitFor();
  // Placement panels finishing their reads can replace the select. Resolve
  // and scroll in one frame, then check the live controls after capture settles.
  await selected.evaluate(center);
  await capture('did-reopen','#exp-content segment-overview .segment-overview');
  assert.equal(await selected.inputValue(),key);
  assert.match(await overview.locator('.experiment-focus').innerText(),/^实验 C[\s\S]*-20%/);
  assert.match(await overview.innerText(),/干预前 3 天 \/ 后 5 天/);
  if(page.viewportSize().width===390){
    // The citation action is accessible before the overview comes into view.
    await page.reload();
    await comparison.getByText('与引用时一致').waitFor();
    await page.locator('#exp-content [data-cite-experiment][data-intent=cite]').click();
    const preview=page.locator('#report-reference-form [data-ref-lines]');
    await preview.waitFor();
    assert.match(await preview.innerText(),/所选版位[\s\S]*实验 C.*干预前 3 天 \/ 后 5 天.*-20%/);
    await page.keyboard.press('Escape');
  }
};

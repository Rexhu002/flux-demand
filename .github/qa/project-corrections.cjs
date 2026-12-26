// Exercise a closed project, its original publication and the next project's
// exact citation through the real loopback service. No company URL or token.
const {chromium}=require('playwright-core');
const {existsSync,mkdirSync,readFileSync}=require('node:fs');
const {join,resolve}=require('node:path');
const {randomUUID}=require('node:crypto');
const assert=require('node:assert/strict');

async function verify({url,password,owner,client,snapshot,result,apps}){
  const {projectClient}=await import('../../adapters/project/client.mjs');
  const tool=projectClient({url,company:'default',token:apps.candidate});
  const out=resolve(process.argv[2]||'outputs/qa/project-corrections');mkdirSync(out,{recursive:true});
  const workspace=()=>owner('/api/workspace'),memory='/api/project-memory?id=1001';
  const api=memory+'&view=corrections',next='/api/project-memory?id=1002&view=';
  const values=(a,b)=>({'arm-1':a,'arm-2':b});
  const receipt=await client.analysis(snapshot,{...result,analysisId:'verified-cost',generatedAt:new Date().toISOString(),
    scope:{...result.scope,aggregation:'pooled_weighted'},question:{id:'valid-acquisition',label:'有效获客成本'},
    qualityChecks:[{key:'dedup',label:'重复线索',unit:'条',value:0,status:'ok'}],limitations:[],inferences:[],recommendations:[],
    facts:[{key:'valid-cpa',label:'有效 CPA',unit:'元',values:values(100000/692,102000/775)},
      {key:'cpa',label:'普通 CPA',unit:'元',values:values(100000/954,102000/926)}]});
  const decision='仅在原入口保留意向确认，附近列表独立复验。';
  const n=(await owner(memory,{op:'capture',eventId:randomUUID(),demandVersion:(await owner(memory)).version,
    analysisReceipt:receipt.id,parts:[{kind:'decision',text:decision}]})).items[0];
  const change=async extra=>{
    const {records,revision,access}=await workspace(),row=records.demands.find(r=>r.id===1001);
    await owner('/api/workspace',{revision,assignmentRevision:access.assignmentRevision,
      changes:[{c:'demands',k:'1001',v:{...row,...extra}}]});
  };
  const week={judgment:decision,nextStep:'先核对获客质量',hidden:false,pinned:false,analysisLinks:[{kind:'decision',id:n.id,version:1}]};
  const monday=new Date(Date.now()+8*3600000);
  monday.setUTCDate(monday.getUTCDate()-(monday.getUTCDay()+6)%7);
  await change({weeklyNotes:{[monday.toISOString().slice(0,10)]:week}});
  const parentVersion=(await owner(memory)).version,demandVersion=(await owner('/api/project-memory?id=1002')).version;
  const {edge}=await owner(next+'lineage',{op:'link',parent:'1001',parentVersion,demandVersion});
  await owner(next+'citations',{op:'cite',edge,parentVersion,demandVersion,doc:'plan',edition:1,thread:n.id,version:1});
  const second=(await owner('/api/project-memory?id=1002',{op:'add',eventId:randomUUID(),demandVersion,
    kind:'decision',text:'下一期独立验证获客质量。',doc:{id:'plan',version:1}})).item;
  const before=await workspace(),third=before.records.demands.find(r=>r.id===1003);
  const followDoc={id:'verify',title:'新入口预算验证',kind:'方案',version:1,updated:new Date().toISOString(),body:'先核查有效线索。'};
  await owner('/api/workspace',{revision:before.revision,assignmentRevision:before.access.assignmentRevision,
    changes:[{c:'demands',k:'1003',v:{...third,projectDocs:[followDoc]}}]});
  const downstream='/api/project-memory?id=1003&view=',thirdVersion=(await owner(downstream+'versions')).version;
  const {edge:nextEdge}=await owner(downstream+'lineage',{op:'link',parent:'1002',parentVersion:demandVersion,demandVersion:thirdVersion});
  await owner(downstream+'citations',{op:'cite',edge:nextEdge,parentVersion:demandVersion,demandVersion:thirdVersion,
    doc:'verify',edition:1,thread:second.id,version:1});
  await change({state:'已结束'});
  assert.equal((await workspace()).access.historyCorrections,true);
  await assert.rejects(client.context('1001'),{status:404});
  const detail=api+'&thread='+n.id+'&version=1',projectVersion=(await owner(memory)).version;
  const later=async(base,sourceVersion,value)=>owner(api,{op:'revise',demandVersion:projectVersion,thread:n.id,version:1,
    base,receipt:receipt.id,sourceVersion,key:'valid-cpa',values:values(100000/692,value)});
  async function candidate(sourceVersion,value){
    const packet=await tool.correctionPreview('1001',{schemaVersion:1,demandId:'1001',segment:result.segment,
      receipt:receipt.id,scope:{...result.scope,aggregation:'pooled_weighted'},provider:result.provenance.provider,
      sourceVersion,generatedAt:new Date().toISOString(),coverage:'complete',dataThrough:result.provenance.dataThrough,
      key:'valid-cpa',unit:'元',values:values(100000/692,value)});
    assert.equal(packet.items.length,1);
    assert.equal(packet.items[0].thread,n.id);
    assert.equal(packet.items[0].status,'candidate');
    assert.doesNotMatch(JSON.stringify(packet),/意向确认|sample-job|A1,A2|B1,B2/);
    return packet;
  }
  const executablePath=[process.env.CHROME_BIN,'/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'].find(p=>p&&existsSync(p));
  const browser=await chromium.launch({headless:true,executablePath});
  const ctx=await browser.newContext({httpCredentials:{username:'owner',password},viewport:{width:1360,height:930},
    locale:'zh-CN',timezoneId:'Asia/Shanghai'});
  const page=await ctx.newPage(),errors=[],writes=[];
  page.setDefaultTimeout(10000);
  page.on('pageerror',e=>errors.push(e.message));
  const weekly=await ctx.newPage();
  weekly.on('pageerror',e=>errors.push(e.message));weekly.setDefaultTimeout(10000);
  const snapshots=[];
  await ctx.route('**/*',r=>{
    const req=r.request(),u=new URL(req.url());
    if(u.origin!==url)return r.abort();
    if(req.method()!=='GET'&&/\/(workspace|agent|experiment-data|assistant)(\/|$)/.test(u.pathname)){
      const snapshot=req.frame().page()===weekly&&u.pathname==='/api/workspace'&&req.postDataJSON()?.appendReport;
      if(snapshot)snapshots.push(snapshot.mode);else writes.push(u.pathname);
    }
    return r.continue();
  });
  const base=url+'/?edition=v2#projects',q=s=>page.locator(s),panel=q('[data-vc-panel]');
  const expect=pattern=>panel.getByText(pattern).first().waitFor();
  const click=name=>panel.getByRole('button',{name,exact:true}).click();
  const save=async name=>{
    assert.deepEqual(errors,[]);
    assert.deepEqual(await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('.vc-panel,.vc-inputs,.vc-table,form.vc-form')]
      .filter(e=>e.clientWidth&&e.scrollWidth>e.clientWidth+2).map(e=>e.className)),[]);
    await page.screenshot({path:join(out,name+'.png'),animations:'disabled'});
  };
  const notice=weekly.locator('[data-week-corrections]'),archive=weekly.locator('.snapshot-article');
  const originalPath='#projects/1001/memory/'+n.id+'/v1';
  async function checkEdition(pattern,name){
    await weekly.bringToFront();
    await weekly.locator('[data-report-library=live]').click();
    await notice.getByText(pattern).waitFor();
    await weekly.locator('#report-current-version').click();
    await archive.getByText(pattern).waitFor();
    assert.equal(await archive.locator('a[href="'+originalPath+'"]').innerText(),'核对决定 · v1');
    assert.equal(await notice.locator('a').getAttribute('href'),'#projects/1001/follow/c-'+n.id+'-1');
    assert.ok((await archive.innerText()).includes(decision));
    assert.doesNotMatch(await notice.innerText(),/7\.11|有效 CPA|推荐卡排序/);
    assert.equal(await notice.evaluate(el=>el.scrollWidth>el.clientWidth+2),false);
    await weekly.screenshot({path:join(out,name+'.png'),animations:'disabled'});
    await page.bringToFront();
  }
  try{
    await weekly.goto(url+'/?edition=v2#reports');
    const saved=weekly.locator('#report-save-status').getByText(/已自动存入报告历史/);
    await saved.waitFor();await weekly.locator('[data-report-mode=week]').click();await saved.waitFor();
    await weekly.locator('#report-current-version').click();
    await archive.locator('a[href="'+originalPath+'"]').waitFor();
    assert.deepEqual(snapshots,['day','week']);
    const original=await workspace();
    const report=original.records.reportHistory.find(r=>r.mode==='week');
    assert.match(report.markdown,/核对决定 · v1/);
    await page.bringToFront();
    await page.goto(base+'/1001/follow');
    await panel.getByText('查看依据').click();
    await expect(/频控策略评审/);await expect(/1 版周报记录/);
    assert.match(await panel.innerText(),/-8\.92%/);
    const at=page.url();
    // A legitimate packet and its altered copy have the same project, grant
    // and version. Only the former may reach the read-only comparison.
    const first=await candidate('draft-2',102000/659),tampered=structuredClone(first);
    tampered.items[0].candidate.values['arm-2']=1;
    await click('导入订正候选');
    const packet=panel.locator('textarea[name=packet]');
    await packet.fill(JSON.stringify(tampered));
    await click('验签并预览');
    await expect(/候选无法核验/);
    assert.equal(await panel.locator('[data-vc-form="accept"]').count(),0);
    assert.equal((await owner(detail)).item.revision,0);
    await packet.fill(JSON.stringify(first));
    await click('验签并预览');
    await expect(/候选已验签/);await expect(/方向反转/);
    const reviewed=panel.locator('[data-vc-form="accept"]');
    assert.match(await reviewed.innerText(),/模拟订正工具/);
    assert.match(await reviewed.innerText(),/\+7\.11%/);
    assert.equal((await owner(detail)).item.revision,0);
    assert.equal((await owner(next+'citations')).items[0].state,'current');
    await save('00-candidate');
    await click('取消');
    await click('补充订正');
    await panel.locator('[name=batch]').fill('source-2');
    await panel.locator('[name=v1]').fill(String(102000/659));
    const preview=panel.locator('[data-vc-preview]');
    await preview.getByText('+7.11%').waitFor();
    const numberEdited=await panel.locator('[name=v1]').inputValue();
    await click('补充订正');
    assert.equal(await panel.locator('[name=v1]').inputValue(),numberEdited);
    assert.equal(await panel.locator('[name=batch]').inputValue(),'source-2');
    const metric=panel.locator('select[name=metric]');
    await metric.selectOption('cpa');
    assert.equal(await metric.inputValue(),'valid-cpa','a metric change must not silently erase the edited number');
    await expect(/已有未提交/);
    assert.equal(await panel.locator('[name=v1]').inputValue(),numberEdited);
    const published=panel.locator('[data-vc-links] details');
    await published.locator('summary').click();
    await published.getByText(/先核对获客质量/).waitFor();
    assert.ok((await published.innerText()).includes(decision));
    await published.locator('summary').click();
    await preview.getByText('+7.11%').waitFor();
    await save('01-preview');
    await click('确认补充订正');
    await expect(/依据已变/);await expect(/频控策略评审/);
    assert.match(await panel.innerText(),/\+5\.08%/);
    assert.equal((await owner(next+'citations')).items[0].state,'pending');
    await checkEdition(/结项依据已订正，待复核/,'week-pending');
    await expect(/新入口预算验证/);
    const effects=panel.locator('[data-vc-links]');
    assert.ok((await effects.innerText()).includes('下接 2 期'));
    await effects.locator('.vi-trace').evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await save('02-changed');
    await click('查找已存报告');
    const originalReport=effects.locator('[data-impact="open-0"]');
    await originalReport.click();
    const stored=effects.locator('[data-impact-reader]');
    await stored.locator('.snapshot-article').waitFor();
    assert.ok((await stored.innerText()).includes(decision));
    assert.equal(await stored.locator('a[href="'+originalPath+'"]').count(),1);
    assert.deepEqual(snapshots,['day','week']);
    await stored.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await save('02-archive');
    const checked=page.waitForResponse(r=>{const p=new URL(r.url()).searchParams;
      return p.get('view')==='impact'&&p.has('reports');});
    await effects.evaluate(el=>el.refreshImpact());await checked;
    await expect(/新入口预算验证/);
    assert.equal(await stored.locator('.snapshot-article').count(),1);
    await click('收起历史报告');
    console.log('PASS exact downstream PRD, related decision, third-phase PRD and original stored report, no new snapshot');
    await page.goto(base+'/1003/docs/verify');
    const origin=q('[data-project-citations] .vi-origin');
    await origin.getByText(/更早的依据待复核/).waitFor();
    assert.ok((await origin.innerText()).includes('推荐卡排序'));
    assert.equal(await origin.locator('a').getAttribute('href'),originalPath);
    await page.setViewportSize({width:375,height:812});
    await q('[data-trace-button]').click();
    await q('[data-impact-slot] .vi-trace').waitFor();
    assert.equal(await q('[data-impact-slot]').evaluate(el=>el.scrollWidth<=el.clientWidth+2),true);
    await q('[data-project-citations]').scrollIntoViewIfNeeded();await save('02-warning-mobile');
    await q('[data-trace-button]').click();
    await q('[data-impact-slot]').waitFor({state:'hidden'});
    await origin.locator('a').click();
    const confirm=page.getByRole('button',{name:'核对跨期引用与存档'});
    await confirm.click();
    await q('.vm-impact .vi-trace').getByText(/新入口预算验证/).waitFor();
    await q('.vm-impact').scrollIntoViewIfNeeded();await save('02-from-note');
    await q('.vm-impact').getByRole('button',{name:'收起引用影响'}).click();
    await q('.vm-impact .vi-trace').waitFor({state:'detached'});
    await page.setViewportSize({width:1360,height:930});
    console.log('PASS the third phase warns about the earlier correction without changing the intermediate decision');
    await page.goto(base);
    await q('[data-vc-count]').getByText('1 条结项复核').waitFor();
    await q('[data-vt-row] .vt-tag').filter({hasText:'依据订正'}).waitFor();
    await page.goto(base+'/attention');
    await panel.getByText('核对变化').click();await expect(/已变/);
    await click('暂缓一天');await expect(/恢复个人提醒/);
    assert.equal((await owner('/api/project-memory?view=corrections&inbox=1')).total,0);
    await click('恢复个人提醒');await expect(/忽略本次/);
    await click('忽略本次');await expect(/恢复个人提醒/);
    await click('恢复个人提醒');await expect(/忽略本次/);
    await page.setViewportSize({width:375,height:844});
    await panel.scrollIntoViewIfNeeded();await save('03-mobile');
    await click('维持原决定');
    await panel.locator('[name=reason]').fill('先核对本期入口');
    await click('撤回原决定');
    await click('忽略本次');
    await expect(/已有未提交/);
    assert.equal(await panel.locator('[name=reason]').inputValue(),'先核对本期入口');
    assert.equal(await panel.locator('form').getAttribute('data-vc-form'),'maintain');
    assert.equal((await owner('/api/project-memory?view=corrections&inbox=1')).total,1);
    await later(1,'source-3',102000/650);
    await click('确认维持原决定');
    await expect(/没有覆盖/);
    assert.equal((await owner(detail)).item.outcome,null);
    await click('读取新版本并核对');await expect(/已切换到订正 2/);
    assert.equal(await panel.locator('[name=reason]').inputValue(),'先核对本期入口');
    await save('04-stale');
    await click('确认维持原决定');await expect(/已维持原决定/);
    assert.equal((await owner(next+'citations')).items[0].state,'reviewed');
    await checkEdition(/订正后已维持原决定/,'week-reviewed');
    await click('导入订正候选');
    await packet.fill(JSON.stringify(await candidate('source-4',102000/602)));
    await click('验签并预览');
    await expect(/候选已验签/);
    assert.equal((await owner(detail)).item.revision,2);
    await q('#toast.show').waitFor({state:'detached'});
    await save('04-mobile-candidate');
    await click('确认补充订正');
    await expect(/依据已变/);
    const accepted=await owner(detail);
    assert.equal(accepted.item.revision,3);
    assert.equal(accepted.item.outcome,null);
    assert.equal(accepted.history[0].change.candidate.application,'corrections');
    assert.equal(accepted.history[0].sourceVersion,'source-4');
    assert.equal(accepted.item.text,decision);
    assert.equal((await owner(next+'citations')).items[0].state,'pending');
    console.log('PASS upstream revision → signed proposal → tampering blocked → preview without write → manual confirmation → original decision still open');
    await page.goto(base+'/1002/docs/plan');
    await page.getByText(/依据已变，待复核/).first().waitFor();
    await page.goto(at);
    await click('撤回原决定');await click('确认撤回原决定');await expect(/已撤回原决定/);
    await page.setViewportSize({width:320,height:788});
    await panel.locator('[data-vc-history] summary').click();
    await save('05-history');
    assert.equal((await owner(next+'citations')).items[0].state,'withdrawn');
    assert.equal((await owner(downstream+'citations')).items[0].upstream.status,'withdrawn');
    assert.equal((await owner(downstream+'citations')).items[0].state,'current');
    await weekly.setViewportSize({width:320,height:790});
    await checkEdition(/原决定已撤回/,'week-withdrawn');
    await weekly.bringToFront();
    const portable=report.markdown.replace(originalPath,url+'/?edition=v2'+originalPath);
    const exported=weekly.waitForEvent('download');
    await weekly.locator('[data-archive-download]').click();
    assert.equal(readFileSync(await (await exported).path(),'utf8'),portable);
    await ctx.grantPermissions(['clipboard-read','clipboard-write'],{origin:url});
    await weekly.locator('[data-archive-copy]').click();
    await weekly.getByText('历史报告已复制').waitFor();
    assert.equal(await weekly.evaluate(()=>navigator.clipboard.readText()),portable);
    assert.deepEqual(snapshots,['day','week']);
    await notice.locator('a').click();
    await weekly.locator('[data-vc-panel]').getByText(/已撤回原决定/).first().waitFor();
    console.log('PASS weekly preview and saved edition check the exact decision without changing the original or its exported text');
    assert.equal((await owner(detail)).history.length,3);
    assert.deepEqual((await workspace()).records,original.records);
    assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
    console.log('PASS closed project v1 → v2 → concurrent v3 → maintain → v4 → withdraw. Original weekly evidence and child document remain unchanged.');
  }catch(e){
    console.error(await panel.innerText({timeout:500}).catch(()=>''),errors);
    await page.screenshot({path:join(out,'failure.png')});throw e;
  }finally{await browser.close();}
}
import('../../adapters/project/check.mjs').then(m=>m.rehearseProject(verify,{corrections:true})).catch(e=>{console.error(e);process.exitCode=1;});

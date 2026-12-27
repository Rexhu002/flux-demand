// Isolated signed-in project brief. All input is local, including the delayed
// analysis and the follow-up edited by a second session during preview.
const assert=require('node:assert/strict');
const {resolve,join}=require('node:path');
const {existsSync,mkdirSync}=require('node:fs');
const {chromium}=require('playwright-core');

module.exports=async function drafts({url,password,client,snapshot,result,owner}){
  const out=resolve(process.argv[2]||'outputs/qa/project-bridge');
  mkdirSync(out,{recursive:true});
  const db=await owner('/api/workspace'),older=db.records.demands.find(v=>v.id===1003);
  const day=n=>new Date(Date.now()+28800000+86400000*n).toISOString().slice(0,10);
  const at=day(-8)+'T02:00:00.000Z';
  const task={id:'important-note',meetingDate:day(-8),meeting:'',dueDate:day(-1),owner:'',status:'待跟进',
    demandId:1001,text:'先核对完整日',updates:[],createdAt:at,updatedAt:at};
  const extra=Array.from({length:13},(_,i)=>({c:'demands',k:String(2001+i),
    v:{...older,id:2001+i,title:'对照样本 '+(i+1),created:day(-30),updated:day(-20)}}));
  const save=v=>({c:'feedback',k:v.id,v});
  await owner('/api/workspace',{revision:db.revision,changes:[save(task),save({...task,id:'due-today',dueDate:day(0),text:'核对今天的进度'}),...extra]});
  const cmd={op:'add',eventId:'day-decision',demandVersion:(await owner('/api/project-memory?id=1001')).version,
    kind:'decision',text:'决定原文只能在授权后阅读'};
  await owner('/api/project-memory?id=1001',cmd);
  const executablePath=[process.env.CHROME_BIN,'/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'].find(p=>p&&existsSync(p));
  const browser=await chromium.launch({headless:true,executablePath});
  const page=await browser.newPage({httpCredentials:{username:'owner',password},viewport:{width:1360,height:880},
    permissions:['clipboard-read','clipboard-write'],locale:'zh-CN',timezoneId:'America/Los_Angeles'});
  const requests=[],errors=[];
  page.setDefaultTimeout(18000);page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',r=>{
    const u=new URL(r.request().url());
    if(u.origin!==url)return r.abort();
    if(u.pathname.startsWith('/api/'))requests.push([r.request().method(),u.pathname,u.searchParams]);
    return r.continue();
  });
  const q=s=>page.locator(s),btn=op=>q('[data-vb='+op+']'),rows=q('.vb-row');
  const panel=q('.vb-review'),preview=panel.locator('pre'),status=q('[data-vb-status]');
  const clip=()=>page.evaluate(()=>navigator.clipboard.readText());
  const wait=async(re)=>status.filter({hasText:re}).waitFor();
  const verify=async name=>{
    assert.deepEqual(errors,[]);
    assert.deepEqual(await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('.vb-board,.vb-row,.vb-review,pre')]
      .filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.className)),[]);
    await page.screenshot({path:join(out,'draft-'+name+'.png'),animations:'disabled'});
  };
  const morning=url+'/?edition=v2#projects/morning';
  try{
    await page.goto(morning);
    await q('[data-vb-id="1001"]').waitFor();
    assert.equal(await rows.count(),12);
    assert.equal(await q('[data-vb-id="1004"]').count(),0);
    assert.equal(await page.evaluate(()=>ProjectBrief.openSelection(['1004'],'day')),false);
    await btn('day').click();await wait(/按保存或回传/);
    const bounds=await page.evaluate(()=>[reportToday(),ProjectPeriod.range('本周',reportToday())]);
    assert.equal(bounds[0],day(0));
    assert.match(await q('[data-vb-date]').innerText(),new RegExp(day(-1)+' 至 '+day(0)));
    assert.match(await q('[data-vb-content]').innerText(),/项目决定/);
    assert.match(await q('[data-vb-content]').innerText(),/已逾期.*先核对完整日/);
    assert.match(await q('[data-vb-content]').innerText(),/今天.*核对今天的进度/);
    assert.match(await q('[data-vb-content]').innerText(),/分析(回传|生成)/);
    await q('[data-vb-changes]').check();
    assert.equal(await rows.count(),2,'a plan date or expiring task is not a saved change');
    await q('[data-vb-all]').check();await verify('changed');
    await q('[data-vb-changes]').uncheck();await btn('next').click();
    await wait(/按保存或回传/);assert.equal(await rows.count(),4);
    const other=rows.first(),title=await other.locator('.vb-name').innerText();
    await other.locator('[data-vb-id]').check();
    await btn('week').click();await wait(/按保存或回传/);
    assert.match(await q('[data-vb-date]').innerText(),new RegExp(bounds[1].from));
    await btn('copy').click();await panel.waitFor();
    const initial=await preview.innerText();
    assert.match(initial,/周报草稿.*已选项目.*3 项/);assert.match(initial,/本期动态/);assert.match(initial,/当前快照/);
    assert.ok(initial.includes(title));assert.match(initial,/频控策略评审/);assert.match(initial,/先核对完整日/);
    assert.doesNotMatch(initial,/决定原文|sample-job|A1|B2|批注提到|可能受|私密样本/);
    await verify('week');
    await page.evaluate(()=>navigator.clipboard.writeText('未授权旧稿'));
    await client.analysis(snapshot,{...result,analysisId:'brief-updated',generatedAt:new Date().toISOString(),
      limitations:['依据已有修订']});
    await btn('confirm').click();await wait(/内容有更新/);
    assert.equal(await clip(),'未授权旧稿');assert.match(await preview.innerText(),/依据已有修订/);
    await btn('confirm').click();await wait(/已复制/);const saved=await clip();
    assert.match(saved,/依据已有修订/);assert.ok(saved.includes(title));
    await btn('clear').click();assert.equal(await q('[data-vb-id]:checked').count(),0);
    assert.equal(await page.evaluate(()=>ProjectBrief.openSelection([1001,'1002',1001],'day')),true);
    await wait(/按保存或回传/);await q('[data-vb-id="1001"]:checked').waitFor();
    assert.equal(await rows.count(),2);assert.equal(page.url(),morning);
    await page.setViewportSize({width:390,height:840});await verify('day-mobile');
    await btn('copy').click();await panel.waitFor();await verify('preview-mobile');
    await owner('/api/workspace',{revision:db.revision+1,changes:[save({...task,text:'同一天修订跟进'})]});
    await btn('confirm').click();await wait(/内容有更新/);
    assert.equal(await clip(),saved);
    assert.match(await preview.innerText(),/仅含已核对的 1\/2 项/);
    assert.doesNotMatch(await preview.innerText(),/推荐卡排序|先核对完整日|同一天修订/);
    assert.ok(await btn('confirm').isDisabled());
    await page.setViewportSize({width:320,height:740});await verify('skip-mobile');
    await q('[data-vb-skip]').check();await btn('confirm').click();await wait(/已跳过 1 项/);
    assert.match(await clip(),/日会草稿.*仅含已核对的 1\/2 项/);
    assert.doesNotMatch(await clip(),/推荐卡排序|先核对完整日|同一天修订/);
    await btn('read').click();await wait(/按保存或回传/);
    assert.match(await q('[data-vb-content]').innerText(),/同一天修订跟进/);
    assert.equal(await q('[data-vb-id]:checked').count(),2);
    await btn('copy').click();await panel.waitFor();
    const before=await clip();
    await page.route('**/api/project-memory?*',r=>r.fulfill({status:403,json:{error:'no access'}}));
    await btn('confirm').click();await wait(/登录或权限已变化/);
    assert.equal(await clip(),before);assert.equal(await rows.count(),0);
    assert.equal(await panel.innerText(),'');assert.ok(await btn('copy').isDisabled());
    assert.equal((await owner('/api/workspace')).revision,db.revision+2);
    assert.equal(requests.filter(([method,path])=>method!=='GET'&&/\/(agent|workspace|project-memory)\b/.test(path)).length,0);
    assert.ok(requests.filter(([,path,params])=>path==='/api/project-memory'&&params.has('brief'))
      .every(([,path,params])=>params.get('ids').split(',').length<=12));
    console.log('PASS dated day/week drafts, cross-page selection, rechecked receipt and follow-up, opt-in partial copy, 1360/390/320 px');

    // The real connector only covers 1001. Expired observation windows put
    // twelve other experiments ahead of its overdue follow-up. Moving those
    // windows forward reverses the batches without changing any grants.
    await page.unroute('**/api/project-memory?*');
    await page.setViewportSize({width:1360,height:880});
    const running=db.records.demands.find(v=>v.id===1001);
    const batches=async(first,revision)=>{
      const changes=extra.slice(0,12).map(({k,v})=>({c:'demands',k,v:{...running,id:v.id,title:v.title,
        expEnd:first?day(3):day(-2),experimentArms:running.experimentArms.map((a,i)=>({...a,sid:'trial-'+k+'-'+i}))}}));
      await owner('/api/workspace',{revision,changes});
      await page.goto(url+'/?edition=v2&inspection='+(first?'first':'last')+'#projects');
    };
    const more=q('[data-vt-act=more]'),directory=q('[data-vt]'),entry=q('[data-vt-row="1001"]');
    const inspect=entry.getByRole('link',{name:/核对数据/});
    const load=async first=>{
      const start=requests.length;
      await more.waitFor();
      if(first)await inspect.waitFor();
      else assert.equal(await inspect.count(),0);
      await more.click();
      await more.waitFor({state:'hidden'});
      await inspect.waitFor();
      const calls=requests.slice(start).filter(([,path,p])=>path==='/api/agent/v1/analysis-results'&&p.has('ids'));
      const last=calls.at(-1)[2].get('ids').split(',');
      assert.equal(last.length,1);
      assert.equal(last.includes('1001'),!first);
      assert.doesNotMatch(await directory.innerText(),/分析回传未启用|读取失败/);
      assert.match(await entry.innerText(),/线索有效率/);
      assert.deepEqual(errors,[]);
    };
    await batches(false,db.revision+2);
    await load(false);
    await directory.screenshot({path:join(out,'today-late-grant.png'),animations:'disabled'});
    await inspect.click();
    await q('[data-vb-slot]').getByText(/依据已有修订/).waitFor();
    const returning=requests.length;
    await page.goBack();
    // Returning from a question restores the requested coverage. Both batches
    // must be authorized again before focus returns to the original link.
    await inspect.and(q(':focus')).waitFor();
    assert.equal(await more.isVisible(),false);
    const batchesRead=requests.slice(returning).filter(([,path,p])=>
      path==='/api/agent/v1/analysis-results'&&p.get('view')==='attention'&&p.has('ids'))
      .map(([, ,p])=>p.get('ids').split(','));
    assert.deepEqual(batchesRead.map(ids=>ids.length),[12,1]);
    assert.deepEqual(batchesRead[1],['1001']);
    assert.equal(new Set(batchesRead.flat()).size,13);
    assert.doesNotMatch(await directory.innerText(),/分析回传未启用|读取失败/);
    assert.match(await entry.innerText(),/线索有效率/);
    assert.deepEqual(errors,[]);
    await batches(true,db.revision+3);
    await load(true);
    await directory.screenshot({path:join(out,'today-early-grant.png'),animations:'disabled'});
    assert.equal((await owner('/api/workspace')).revision,db.revision+4);
    console.log('PASS 13 active projects, unauthorized first or last batch, authorized analysis remains reachable after returning');
  }catch(e){
    console.log(errors,await q('#project-space').innerText().catch(()=>''));
    await page.screenshot({path:join(out,'draft-failure.png')});throw e;
  }finally{await browser.close();}
};

if(require.main===module)import('../../adapters/project/check.mjs').then(m=>m.rehearseProject(module.exports)).catch(e=>{
  console.error(e);process.exitCode=1;
});

// Loopback only. The synthetic provider reports metadata and excerpts using
// its own scoped client. Neither the browser nor this test opens the PRD.
const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const {spawn}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const {once}=require('node:events');
const {existsSync,mkdtempSync,mkdirSync,readFileSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join,resolve}=require('node:path');
const {pathToFileURL}=require('node:url');

async function verify(){
  const {projectClient}=await import(pathToFileURL(resolve('adapters/project/client.mjs')).href);
  const out=resolve(process.argv[2]||'outputs/qa/project-materials-receipt');
  mkdirSync(out,{recursive:true});
  const dir=mkdtempSync(join(tmpdir(),'material-browser-')),password=randomUUID();
  const company='default',id='1',apps=['record','summary'].map((grant,i)=>({
    id:'mock-doc-'+i,label:i?'模拟阅读端':'模拟资料源',token:randomUUID(),company,demandIds:[id],
    actions:['project.context.read','project.materials.read','project.materials.'+grant]}));
  const app=spawn(process.execPath,['server/local.mjs'],{env:{HOST:'127.0.0.1',PORT:'0',DATA_DIR:dir,
    FLOWDESK_OWNER_PASSWORD:password,FLOWDESK_HISTORY_POLICY:JSON.stringify({default:{materials:true}}),
    FLOWDESK_AGENT_CONNECTORS:JSON.stringify(apps)}});
  const errors=[],network=[],downloads=[];
  let browser,page;
  try{
    const [line]=await once(app.stdout,'data',{signal:AbortSignal.timeout(15000)});
    const url='http://'+String(line).match(/127\.0\.0\.1:\d+/)[0];
    const owner=async(path,data)=>{
      const response=await fetch(url+path,{method:data?'POST':'GET',redirect:'error',
        headers:{Authorization:'Basic '+Buffer.from('owner:'+password).toString('base64'),'Content-Type':'application/json'},
        body:data&&JSON.stringify(data)});
      assert.equal(response.status,200,path);return response.json();
    };
    const toggle=async(connector,enabled)=>{
      const path='/api/agent/v1/connectors';
      const {generation}=(await owner(path)).connectors.find(c=>c.id===connector);
      await owner(path,{connector,enabled,generation});
    };
    const prdUrl='https://docs.example/reference-only';
    const row={id:1,owner:'',title:'线索有效性 · 方案评审',priority:'P1 高',cat:'广告体验',state:'待排期',
      created:'2026-12-01',updated:'2026-12-01',logs:[],prdUrl};
    await owner('/api/workspace',{revision:0,changes:[{c:'demands',k:id,v:row}]});
    for(const a of apps)await toggle(a.id,true);
    const [writer,reader]=apps.map(({token})=>projectClient({url,company,token}));
    const context=async(client=reader)=>(await client.context(id)).materials;
    const report=async(state,sourceVersion,fields={})=>{
      const {key,revision:baseRevision}=(await context(writer)).binding;
      const attempt={schemaVersion:1,key,eventId:randomUUID(),baseRevision,observedAt:new Date().toISOString(),
        state,sourceVersion,...(state==='summary'?{expiresAt:new Date(Date.now()+3600000).toISOString()}:{}),...fields};
      await writer.recordMaterial(id,attempt);return attempt;
    };
    const executablePath=[process.env.CHROME_BIN,'/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'].find(p=>p&&existsSync(p));
    browser=await chromium.launch({headless:true,executablePath});
    page=await browser.newPage({httpCredentials:{username:'owner',password},viewport:{width:1360,height:850},
      locale:'zh-CN',timezoneId:'Asia/Shanghai'});
    page.setDefaultTimeout(12000);
    page.on('pageerror',e=>errors.push(e.message));
    page.on('download',d=>downloads.push(d.suggestedFilename()));
    const reading=r=>{const u=new URL(r.url());return u.pathname==='/api/project-memory'&&u.searchParams.get('view')==='materials';};
    let interrupt=false;
    await page.route('**/*',route=>{
      const req=route.request(),u=new URL(req.url());
      if(u.origin!==url){network.push('external');return route.abort();}
      if(reading(req)&&interrupt){interrupt=false;return route.fulfill({status:503,json:{error:'模拟中断'}});}
      if(req.method()!=='GET'&&/\/api\/(agent|project-memory|assistant|experiment-data|workspace)/.test(u.pathname))
        network.push(u.pathname);
      return route.continue();
    });
    const q=s=>page.locator(s),host=q('[data-material-receipts]'),link=q('a[href="'+prdUrl+'"]');
    const version=host.locator('summary'),button=host.locator('button');
    const read=async run=>{
      const [response]=await Promise.all([page.waitForResponse(reading),run()]);
      assert.equal(response.status(),200);
      return (await response.json()).items;
    };
    const shot=async name=>{
      await q('#toast').waitFor({state:'hidden'});
      assert.deepEqual(errors,[]);
      assert.deepEqual(await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('[data-material-receipts]')]
        .filter(e=>e.clientWidth&&e.scrollWidth>e.clientWidth+2).map(e=>e.className)),[]);
      await page.screenshot({path:join(out,name+'.png'),animations:'disabled'});
    };
    const first='仅按已关联线索检查获客成本。',second='补充核对跨组冲突数。',last='短时授权的新摘要。';
    const download=async(status,revision,sourceVersion)=>{
      const [file]=await Promise.all([page.waitForEvent('download'),button.click()]);
      assert.equal(file.suggestedFilename(),'AD-1-prd-sources.json');
      const raw=readFileSync(await file.path(),'utf8');await file.delete();
      for(const secret of [prdUrl,'https://',first,second,last,password,...apps.map(a=>a.token)])assert.ok(!raw.includes(secret));
      const data=JSON.parse(raw);
      assert.equal(data.contentRead,false);assert.equal(data.includesSummary,false);
      assert.equal(data.receipts.length,1);
      const [meta]=data.receipts;
      assert.equal(meta.status,status);assert.equal(meta.revision,revision);assert.equal(meta.sourceVersion,sourceVersion);
      assert.ok(!['summary','prdUrl','key','binding','connector'].some(k=>Object.hasOwn(meta,k)));
      assert.equal(meta.source,apps[0].label);return meta;
    };
    const start=url+'/?edition=v2#projects/1';
    assert.deepEqual(await read(()=>page.goto(start+'/docs')),[]);
    await link.getByText('外部链接 · 未读取全文').waitFor();assert.ok(await host.isHidden());
    assert.equal((await context()).summaryRead,false);
    await shot('01-link');
    const old=await report('summary','v2',{scope:'方案第 2 节',summary:first,generated:true});
    await read(()=>page.goto(start));await version.getByText('已读摘要 · v2').waitFor();await version.click();
    assert.ok((await host.innerText()).includes(first));
    assert.match(await host.innerText(),/方案第 2 节.*AI 摘要，待核对/);
    assert.equal((await context()).contentRead,false);assert.equal((await context()).summaryRead,true);
    assert.ok(!JSON.stringify(await context(writer)).includes(first));
    await shot('02-summary');
    const current=await download('summary',1,'v2');
    assert.equal(current.scope,'方案第 2 节');assert.equal(current.generated,true);
    console.log('PASS PRD link alone differs from a v2 AI excerpt, scoped reader sees the excerpt, download includes metadata only');

    await report('version','v3');
    await button.click();
    await host.getByText(/摘要已过期.*曾读 v2.*来源已到 v3/).waitFor();
    assert.equal(downloads.length,1,'stale export cancelled');
    assert.ok(!(await host.textContent()).includes(first));
    assert.equal((await context()).summaryRead,false);
    assert.equal((await writer.recordMaterial(id,old)).replayed,true);
    const stale=await download('stale',2,'v3');
    assert.equal(stale.readVersion,'v2');assert.equal(stale.scope,undefined);
    await version.click();await shot('03-stale');
    console.log('PASS version-only v3 suppresses stale text and the open download; a replay cannot revive v2');

    await report('summary','v3',{scope:'评审结论',summary:second,generated:false});
    await page.setViewportSize({width:375,height:810});
    interrupt=true;
    await page.goto(start+'/docs');
    await link.getByText('外部链接 · 未读取全文').waitFor();
    await button.getByText('阅读状态暂不可查，重试').waitFor();
    assert.ok(!(await host.textContent()).includes(first));
    await button.click();await host.getByText('已读摘要 · v3').waitFor();
    await version.click();
    assert.match(await host.innerText(),/评审结论.*来源摘录/);
    assert.ok((await host.innerText()).includes(second));
    assert.ok(!(await host.textContent()).includes(first));
    assert.equal((await context()).readings[0].summary,second);
    await shot('04-restored');
    await page.setViewportSize({width:320,height:750});
    await link.getByText('外部链接 · 未读取全文').waitFor();
    await shot('05-narrow');
    const restored=await download('summary',3,'v3');
    assert.equal(restored.readVersion,'v3');assert.equal(restored.generated,false);
    await toggle(apps[0].id,false);
    await button.click();await host.waitFor({state:'hidden'});
    assert.equal(downloads.length,3);assert.equal(await host.textContent(),'');
    assert.deepEqual((await context()).readings,[]);
    await toggle(apps[0].id,true);
    assert.deepEqual(await read(()=>page.reload()),[]);
    console.log('PASS v3 excerpt after a retry, revocation clears the page and cancels export, regrant cannot revive it, no provider request');
    await assert.rejects(writer.recordMaterial(id,old),{status:409});
    const revision='v4-'+'sample'.repeat(12);
    const grant=await report('summary',revision,{scope:'试阅',summary:last,generated:false,expiresAt:new Date(Date.now()+7000).toISOString()});
    await read(()=>page.goto(start));
    await host.getByText('已读摘要 · v4').waitFor();
    assert.ok((await host.textContent()).includes(last));
    await host.scrollIntoViewIfNeeded();await shot('06-version');
    // Keep the document open. The receipt expires without any click or
    // refresh. An unexpired version from a previous grant cannot replace it.
    await host.getByText('摘要授权已过期').waitFor({timeout:18000});
    assert.ok(!(await host.textContent()).includes(last));
    // The browser counts network time against the grant. On a slow response
    // it can clear the text before the source's actual deadline.
    await page.waitForFunction(deadline=>Date.now()>=deadline,Date.parse(grant.expiresAt));
    assert.equal((await context()).summaryRead,false);
    await download('expired',1,revision);
    const stored=JSON.stringify(await owner('/api/workspace'));
    for(const excerpt of [first,second,last])assert.ok(!stored.includes(excerpt));
    assert.deepEqual(network,[]);assert.deepEqual(errors,[]);
    console.log('PASS newly granted v4 expires on the open page, receipt stays inspectable, no shared workspace copy');
  }catch(e){
    if(page){
      console.error(errors,network,(await page.locator('body').innerText()).slice(-900));
      await page.screenshot({path:join(out,'failure.png')});
    }
    throw e;
  }finally{
    await browser?.close();
    if(app.exitCode===null&&app.signalCode===null){const closed=once(app,'close');app.kill();await closed;}
    rmSync(dir,{recursive:true,force:true});
  }
}

verify().catch(e=>{console.error(e);process.exitCode=1;});

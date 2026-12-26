// Two companies share an origin, owner, project ID, connector ID and analysis ID.
// Exercise the public adapter, real SQLite, workspace and browser. No demo mode.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const {once}=require('node:events');
const {readFileSync,existsSync,mkdtempSync,mkdirSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join,resolve}=require('node:path');
const root=resolve(__dirname,'../..');
const out=resolve(process.argv[2]||'outputs/qa/project-portability');

async function run(){
  const {projectClient}=await import('../../adapters/project/client.mjs');
  const {experiment}=await import('../../tests/review-fixture.mjs');
  const companies=['default',randomUUID()],password=randomUUID();
  const apps=companies.map((company,i)=>({id:'local',company,label:i?'模拟来源乙':'模拟来源甲',
    demandIds:['1'],token:randomUUID(),actions:['project.context.read','project.analysis.read','analysis.submit']}));
  mkdirSync(out,{recursive:true});
  const dir=mkdtempSync(join(tmpdir(),'flowdesk-portability-'));
  const app=spawn(process.execPath,['server/local.mjs'],{cwd:root,env:{
    DATA_DIR:dir,HOST:'127.0.0.1',PORT:'0',FLOWDESK_OWNER_PASSWORD:password,FLOWDESK_AGENT_CONNECTORS:JSON.stringify(apps)}});
  let browser,page;
  try{
    const [line]=await once(app.stdout,'data',{signal:AbortSignal.timeout(15000)});
    const url='http://'+String(line).match(/127\.0\.0\.1:\d+/)[0];
    const owner=async(path,body)=>{
      const res=await fetch(url+path,{method:body?'POST':'GET',headers:{
        authorization:'Basic '+Buffer.from('owner:'+password).toString('base64'),'content-type':'application/json'},
        body:body?JSON.stringify(body):undefined,redirect:'error'});
      const data=await res.json();
      assert.equal(res.status,200,path+' '+(data.error||''));return data;
    };
    const markdown=readFileSync(join(root,'dist/workspace.md'),'utf8')
      .replace('媒体商业化示例公司','测试公司乙').replace('company: ','portable_preferences_export: false\ncompany: ');
    await owner('/api/companies',{id:companies[1],markdown,version:0});
    async function seed(app,i){
      const suffix='?company='+app.company;
      const row=experiment({did:false,places:[i?'乙位置':'甲位置']});
      row.title=i?'乙项目':'甲项目';
      row.sidDaily=row.sidDaily.map(x=>({...x,deep:2,spend:x.sid===row.experimentArms[0].sid?i?126:42:i?134:56}));
      await owner('/api/workspace'+suffix,{revision:0,changes:[{c:'demands',k:'1',v:row}]});
      await owner('/api/agent/v1/connectors'+suffix,{connector:app.id,enabled:true,generation:''});
      const client=projectClient({url,...app}),snapshot=await client.context('1'),exp=snapshot.experiment;
      const values=(a,b)=>Object.fromEntries(exp.arms.map((x,n)=>[x.id,n?b:a]));
      const facts=[{key:'cpa',label:'普通 CPA',unit:'元',values:i?values(63,67):values(21,28)}];
      if(!i)facts.push({key:'valid_cpa',label:'有效 CPA',unit:'元',values:values(47,56)});
      const result={schemaVersion:1,analysisId:'sample',demandId:'1',segment:exp.segment,
        configVersion:exp.configVersion,generatedAt:new Date().toISOString(),skill:{id:'quality',version:'1.0'},
        question:{id:'cost',label:'获客成本'},scope:{...exp.ordinary,placements:exp.placements,
          armIds:exp.arms.map(x=>x.id),aggregation:'pooled_weighted'},
        provenance:{provider:'fixture',jobRef:i?'second-job':'first-job',coverage:'complete',dataThrough:exp.ordinary.endDate},
        facts,qualityChecks:i?[]:[{key:'dedup',label:'重复线索',unit:'条',value:0,status:'ok'}],
        limitations:[],inferences:[],recommendations:[]};
      const receipt=await client.analysis(snapshot,result);
      const evidence=await client.evidence('1',receipt.id);
      assert.deepEqual(evidence.facts,facts);
      assert.equal(evidence.configVersion,exp.configVersion);
      return {client,receipt,company:app.company,title:row.title,facts};
    }
    const [a,b]=await Promise.all(apps.map(seed));
    assert.notEqual(a.receipt.id,b.receipt.id);
    await assert.rejects(projectClient({url,token:apps[0].token,company:b.company}).context('1'),{status:401});
    await assert.rejects(b.client.evidence('1',a.receipt.id),/404|分析回执不匹配/);
    console.log('PASS two isolated companies with matching identifiers, distinct credentials and scoped analysis receipts');

    const executablePath=[process.env.CHROME_BIN,'/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'].find(f=>f&&existsSync(f));
    browser=await chromium.launch({headless:true,executablePath});
    page=await browser.newPage({httpCredentials:{username:'owner',password},acceptDownloads:true,viewport:{width:1360,height:920},
      permissions:['clipboard-read','clipboard-write'],locale:'zh-CN',timezoneId:'Asia/Shanghai'});
    page.setDefaultTimeout(18000);
    const errors=[],writes=[];
    let legacy=false;
    const projectionRequests=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',r=>{
      const u=new URL(r.request().url());
      if(u.origin!==url)return r.abort();
      if(legacy&&u.pathname==='/api/agent/v1/analysis-results'&&u.searchParams.has('ids')){
        const ranked=u.searchParams.has('metricOrder');
        projectionRequests.push(ranked);
        if(ranked)return r.fulfill({status:422,json:{error:'unsupported query option'}});
      }
      if(r.request().method()!=='GET'&&/^\/api\/(workspace|agent|companies|experiment-data|project-memory)/.test(u.pathname))writes.push(u.pathname);
      return r.continue();
    });
    const q=s=>page.locator(s);
    const shot=name=>page.screenshot({path:join(out,name+'.png'),animations:'disabled'});
    const panel=q('#settings-preferences flow-preferences'),action=k=>panel.locator('[data-pref-action="'+k+'"]');
    const enabled=panel.locator('[data-pref-switch=valid_cpa]');
    const visit=(company,path)=>page.goto(url+'/?edition=v2'+(company==='default'?'':'&company='+company)+'#'+path);
    const settings=company=>visit(company,'company/preferences');
    await settings(a.company);
    await panel.locator('[data-pref-value=cpa]').click();
    await panel.locator('[data-pref-value=blockers]').click();
    await panel.locator('[data-pref-switch=showCoverage]').check();
    await enabled.check();
    await action('export').click();
    await panel.getByText('导出预览',{exact:true}).waitFor();
    const load=page.waitForEvent('download');await action('confirm').click();
    const file=await load,payload=readFileSync(await file.path(),'utf8'),prefs=JSON.parse(payload);
    assert.deepEqual(prefs,{preferenceSchema:1,homeOrder:['blockers','decisions','upcoming'],
      metricOrder:['valid_cpa','cpa','spend','impressions','clicks','ctr','deep','cvr'],
      reportOrder:['project','status','plan','evidence','experiment'],showOriginalWithExploration:false,showCoverage:true});
    assert.deepEqual(writes,[]);
    const inspect=async(ctx,available)=>{
      await visit(ctx.company,'projects/morning');
      const row=q('.vb-row').filter({hasText:ctx.title}),result=row.locator('.vb-result');
      const score=available?/有效 CPA.*47 元.*56 元/:/普通 CPA.*63 元.*67 元/;
      assert.match(await result.innerText(),score);
      if(!available)assert.match(await row.innerText(),/未提供有效 CPA.*线索质量/);
      await q('[data-vb=copy]').click();await q('[data-vb-status]').getByText(/已复制/).waitFor();
      const copied=await page.evaluate(()=>navigator.clipboard.readText());
      assert.match(copied,score);
      if(!available)assert.match(copied,/未提供有效 CPA.*线索质量/);
      assert.doesNotMatch(copied,/job|fixture-sid/);
      await row.locator('.vb-caption a').click();
      const sourceRows='[aria-label="各组指标，可左右滚动"] tbody tr';
      const pairs='[aria-label="各实验组对照变化"] tbody tr';
      const detail=q('[data-vb-slot]'),data=detail.locator(sourceRows);
      const first=await data.first().locator('th').innerText();
      assert.equal(first.split('\n')[0],available?'有效 CPA':'普通 CPA');
      assert.equal(await data.count(),available?2:1);
      // The derived contrast is a separate table, not an extra raw fact.
      assert.equal(await detail.locator(pairs).count(),available?1:0);
      assert.deepEqual(await detail.locator(pairs+' td').allTextContents(),
        available?['+33.33%','+19.15%','—']:[]);
      if(available){
        assert.match(await detail.innerText(),/重复线索 0 条/);
        assert.doesNotMatch(await detail.innerText(),/未提供有效 CPA/);
      }else{
        assert.match(await detail.innerText(),/未提供有效 CPA.*线索质量/);
        assert.doesNotMatch(await detail.innerText(),/47 元|56 元|重复线索|甲位置|模拟来源甲/);
      }
      await detail.scrollIntoViewIfNeeded();await shot(available?'a-analysis':'b-gap');
      await detail.locator('[data-vb=record]').click();
      const modal=q('dialog.va-note[open]'),decision=ctx.title+'保持观察';
      await modal.locator('[name=decision]').fill(decision);
      await modal.locator('[type=submit]').click();
      await modal.getByText('已记入项目记忆').waitFor();
      const {items}=await owner('/api/project-memory?id=1&company='+ctx.company);
      assert.equal(items.length,1);assert.equal(items[0].text,decision);
      assert.equal(items[0].analysisReceipt,ctx.receipt.id);
      await modal.getByRole('button',{name:'关闭',exact:true}).first().click();
      await visit(ctx.company,'projects/1/memory');
      await q('.vm-note [data-va=proof]').first().click();
      await modal.locator(sourceRows).first().waitFor();
      assert.equal(await modal.locator(sourceRows).count(),available?2:1);
      assert.equal(await modal.locator(pairs).count(),available?1:0);
      if(!available)assert.match(await modal.innerText(),/未提供有效 CPA/);
      await modal.getByRole('button',{name:'关闭',exact:true}).first().click();
      assert.deepEqual((await ctx.client.evidence('1',ctx.receipt.id)).facts,ctx.facts);
    };
    await inspect(a,true);
    console.log('PASS first company prioritizes valid_cpa consistently on brief, clipboard, detail and saved decision evidence');
    await settings(a.company);
    await q('#company-picker').selectOption(b.company);
    await page.waitForURL(/company=.+#company$/);
    await q('[data-settings-section=preferences]').click();
    await enabled.waitFor();assert.equal(await enabled.isChecked(),false);
    assert.equal(await action('export').count(),0);
    assert.match(await panel.innerText(),/本公司未开放偏好导出/);
    const upload=text=>panel.locator('[type=file]').setInputFiles({name:'prefs.json',mimeType:'application/json',buffer:Buffer.from(text)});
    await upload(JSON.stringify({...prefs,sid:'rejected'}));
    await panel.getByRole('alert').waitFor();
    assert.equal(await action('confirm').count(),0);
    await upload(payload);await action('cancel').click();assert.equal(await enabled.isChecked(),false);
    await upload(payload);await panel.getByText('导入预览',{exact:true}).waitFor();
    await action('confirm').click();await page.reload();
    assert.equal(await enabled.isChecked(),true);
    await inspect(b,false);
    await visit(b.company,'experiments/1/1');
    const split=q('.review-split:visible').first();
    await split.waitFor();
    assert.equal(await split.getAttribute('open'),'');
    assert.match(await split.innerText(),/分流暂不能判断/);
    assert.match(await split.innerText(),/缺少实际入组量/);
    const first=q('.segment-overview:visible table tbody tr').first();
    assert.match(await first.innerText(),/CPA\s+63 元\s+67 元\s+\+6\.35%/);
    assert.doesNotMatch(await first.innerText(),/有效 CPA/);
    await split.scrollIntoViewIfNeeded();await shot('b-coverage');
    console.log('PASS second company keeps ordinary CPA, flags missing effective cost and enrollment without substituting exposure or conversion');
    await settings(b.company);
    await action('reset').click();await action('confirm').click();
    assert.equal(await enabled.isChecked(),false);
    await settings(a.company);
    assert.equal(await enabled.isChecked(),true);
    legacy=true;
    await visit(a.company,'projects/morning');
    const old=q('.vb-row').filter({hasText:a.title});
    assert.match(await old.locator('.vb-result').innerText(),/普通 CPA.*21 元.*28 元/);
    assert.match(await old.innerText(),/没有读取全部指标/);
    assert.doesNotMatch(await old.innerText(),/未提供有效 CPA/);
    assert.deepEqual(projectionRequests,[true,false]);
    console.log('PASS legacy brief falls back only once and distinguishes unprojected metrics from unavailable data');
    assert.deepEqual(writes,['/api/project-memory','/api/project-memory']);
    assert.deepEqual(errors,[]);
    console.log('PASS preview, sensitive file rejection, cancel, import, reload and isolated reset, only two explicit journal writes');
  }catch(e){
    if(page){
      console.error((await page.locator('body').innerText()).slice(-620));
      await page.screenshot({path:join(out,'failure.png')});
    }
    throw e;
  }finally{
    try{await browser?.close();}finally{
      if(app.exitCode===null&&app.signalCode===null){const exit=once(app,'close');app.kill();await exit;}
      rmSync(dir,{recursive:true,force:true});
    }
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});

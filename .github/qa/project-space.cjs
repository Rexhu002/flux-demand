// Localhost only. The app and the credentials are disposable; no IM network calls.
const {chromium}=require('playwright-core');
const {join,resolve}=require('node:path');
const {existsSync,mkdtempSync,rmSync,mkdirSync}=require('node:fs');
const {spawn}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const {tmpdir}=require('node:os');
const {once}=require('node:events');
const assert=require('node:assert/strict');
async function main(){

  const dir=mkdtempSync(join(tmpdir(),'project-v2')),password=randomUUID();
  const out=resolve(process.argv[2]||'outputs/qa/project-space');mkdirSync(out,{recursive:true});
  const app=spawn(process.execPath,['server/local.mjs'],{cwd:resolve(__dirname,'../..'),env:{DATA_DIR:dir,PORT:'0',
    FLOWDESK_OWNER_PASSWORD:password}});
  let browser,page;
  try{
    const [ready]=await once(app.stdout,'data',{signal:AbortSignal.timeout(10000)});
    const url='http://'+String(ready).match(/127\.0\.0\.1:\d+/)[0],auth='Basic '+Buffer.from('owner:'+password).toString('base64');
    const query=async body=>{
      const res=await fetch(url+'/api/workspace',{method:body?'POST':'GET',headers:{authorization:auth,'content-type':'application/json'},body:body&&JSON.stringify(body)});
      assert.equal(res.status,200);return res.json();
    };
    await query({revision:0,changes:[{c:'demands',k:'1001',v:{id:1001,title:'推荐卡排序',owner:'',cat:'广告体验',priority:'P1 高',
      state:'待排期',placements:['feed'],sidStart:'2020-11-19',sid:'b',expStart:'2020-11-20',
      experimentArms:[{role:'control',name:'对照组',sid:'a',strategy:'原策略',share:50},{role:'treatment',name:'实验组',sid:'b',strategy:'调整',share:50}],
      created:'2026-12-01',updated:'2026-12-01',logs:[],rank:1,planStart:'2026-12-21',planEnd:'2026-12-23'}}]});
    const executablePath=[process.env.CHROME_BIN,'/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'].find(p=>p&&existsSync(p));
    browser=await chromium.launch({executablePath,headless:true});
    page=await browser.newPage({httpCredentials:{username:'owner',password},viewport:{width:1360,height:840},locale:'zh-CN',timezoneId:'Asia/Shanghai'});
    const errors=[];page.on('pageerror',error=>console.error(error.stack)||errors.push(error.message));
    page.setDefaultTimeout(6000);
    await page.route('**/*',r=>new URL(r.request().url()).origin===url?r.continue():r.abort());
    const q=selector=>page.locator(selector);
    const shot=async name=>page.screenshot({path:join(out,name+'.png')});
    const target='/#projects/1001';
    const projects='/?edition=v2&demo=hive#projects';
    await page.goto(url+projects);
    await q('.v-table-row').first().waitFor();
    await shot('projects');
    await q('.v-search input').fill('推荐卡排序');
    await q('.v-table-row').click();
    await q('.v-priority').waitFor();
    await shot('overview');
    await q('.v-priority [data-feedback-new]').click();
    assert.equal(await q('#feedback-form select[name=demandId]').inputValue(),'1001');
    await q('#feedback-form textarea[name=text]').fill('复查版位覆盖');
    await q('[data-feedback-days="1"]').click();
    await q('#feedback-form .primary').click();
    await q('.v-priority').getByText('复查版位覆盖',{exact:false}).waitFor();
    assert.equal(await q('#detail[open]').count(),0);
    const section=name=>q('.v-tabs a[href$="/'+name+'"]').click();
    await section('experiments');
    await q('.v-stage').first().waitFor();
    await shot('experiment');
    await q('.v-stage').first().getByText('分析本段').click();
    await q('#experiment-title').waitFor();
    assert.ok(page.url().includes('#experiments/1001/1'));
    await page.getByText('返回项目',{exact:true}).click();
    await q('.v-stage').first().waitFor();
    await q('[data-v2=analysis]').click();
    const analysis=q('.vw-editor textarea');
    assert.match(await analysis.inputValue(),/第 2 段.*周边推荐卡/);
    assert.match(await analysis.inputValue(),/SID B2/);
    await analysis.fill('原草稿保留');
    await section('experiments');await q('[data-v2=analysis]').click();
    assert.equal(await analysis.inputValue(),'原草稿保留');
    page.once('dialog',d=>d.accept());await q('[data-vw=discard]').click();
    await q('.vw-article').waitFor();
    await section('follow');await q('.v-task, .feedback-linked').first().waitFor();
    await shot('follow');
    await section('history');await q('.v-history').waitFor();await shot('history');
    await section('docs');
    await q('.vw-article').waitFor();await shot('docs');
    await q('.vw-index a[href$="/new"]').click();
    const body=q('.vw-editor textarea'), title=q('.vw-editor input[name=title]');
    await q('.vw-editor select').selectOption({label:'实验分析'});
    await q('[data-vw=template]').click();
    await q('[data-vw=summary]').click();
    assert.match(await body.inputValue(),/AD-1001/);
    await title.fill('排序策略 · 阶段复盘');
    await body.fill('## 阶段复盘\n- **第 2 段** 待核对\n- 确认 SID');
    await section('overview');await q('.v-priority').waitFor();
    await section('docs');await q('.vw-index a[href$="/new"]').first().click();
    assert.match(await body.inputValue(),/确认 SID/);
    await q('[data-vw=preview]').click();
    await q('.vw-article strong').waitFor();
    await q('.vw-editor [type=submit]').click();
    await q('.vw-article h1').getByText('排序策略 · 阶段复盘').waitFor();
    await page.reload();
    await q('.vw-article h1').getByText('排序策略 · 阶段复盘').waitFor();
    await q('[data-vw=edit]').click();
    await body.fill('第二版');
    await body.press('Control+s');
    await q('[data-vw=previous]').click();
    await q('.vw-article strong').waitFor();
    await q('[data-vw=back]').click();
    await q('[data-v-switch]').selectOption('1002');
    await q('.vw-paper .v-empty').waitFor();
    assert.doesNotMatch(await q('#project-space').innerText(),/阶段复盘/);
    await q('[data-v-switch]').selectOption('1001');
    await q('.vw-article').waitFor();
    await page.setViewportSize({width:390,height:844});
    await q('#toast').waitFor({state:'hidden'});await shot('mobile-docs');
    for(const tab of ['overview','experiments','follow','history']){
      await section(tab);await q('.v-tabs a[aria-current][href$="/'+tab+'"]').waitFor();
      await shot('mobile-'+tab);
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'overflow '+tab);
    }
    await page.setViewportSize({width:1360,height:840});
    await q('.v-crumb a').click();
    await q('.v-recent').first().click();
    await q('.v-history').waitFor();
    await q('.v-crumb a').click();
    await q('[data-v2=create]').click();
    await q('#reqform [name=title]').fill('新项目演练');
    await q('#owner-options label').first().click();
    await q('#reqform [type=submit]').click();
    await q('.v-title h1').getByText('新项目演练').waitFor();
    await page.keyboard.press('Control+k');
    await q('#find-query').fill('推荐卡排序');
    await q('[data-find-row="1001"]').click();
    await q('.v-title h1').getByText('推荐卡排序').waitFor();
    await page.goto(url+target+'/docs/new');
    await title.fill('正式库测试');await body.fill('仅测试用数据库');
    await q('.vw-editor [type=submit]').click();
    await q('.vw-article h1').getByText('正式库测试').waitFor();
    await page.reload();await q('.vw-article h1').getByText('正式库测试').waitFor();
    const result=await query();
    assert.equal(result.records.demands[0].projectDocs.length,1);
    assert.equal(result.records.demands[0].projectDocs[0].body,'仅测试用数据库');
    assert.deepEqual(errors,[]);
    console.log('PASS project navigation, stage continuity, draft recovery, Markdown, history, responsive views, project isolation and SQLite persistence');

  }catch(e){
    if(page){
      console.log((await page.locator('body').innerText()).slice(-460));
      await page.screenshot({path:join(out,'failure.png')});
    }
    throw e;
  }finally{
    await browser?.close();
    app.kill();await once(app,'exit',{signal:AbortSignal.timeout(4000)}).catch(()=>app.kill('SIGKILL'));
    rmSync(dir,{recursive:true,force:true});
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});

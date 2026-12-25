// A disposable HTTP + SQLite instance. Chromium is restricted to its loopback origin.
const {chromium}=require('playwright-core');
const {existsSync,mkdirSync}=require('node:fs');
const {resolve,join}=require('node:path');
const assert=require('node:assert/strict');

async function verify({url,password,client,snapshot,result,owner}){
  const out=resolve(process.argv[2]||'outputs/qa/project-bridge');
  mkdirSync(out,{recursive:true});
  const executablePath=[process.env.CHROME_BIN,'/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'].find(p=>p&&existsSync(p));
  const browser=await chromium.launch({headless:true,executablePath});
  const page=await browser.newPage({httpCredentials:{username:'owner',password},viewport:{width:1360,height:860},
    permissions:['clipboard-read','clipboard-write'],locale:'zh-CN',timezoneId:'Asia/Shanghai'});
  const errors=[],requests=[];
  page.setDefaultTimeout(12000);
  page.on('pageerror',error=>errors.push(error.message));
  await page.route('**/*',r=>{
    const u=new URL(r.request().url());
    if(u.origin!==url)return r.abort();
    if(u.pathname.startsWith('/api/agent/'))requests.push([r.request().method(),u.pathname]);
    return r.continue();
  });
  const q=s=>page.locator(s);
  const shot=name=>page.screenshot({path:join(out,name+'.png'),animations:'disabled',fullPage:true});
  const check=async()=>{
    assert.deepEqual(errors,[]);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));
  };
  try{
    await page.goto(url+'/?edition=v2#projects');
    await q('[href="#projects/morning"]').first().click();
    const brief=q('[data-vb-content]');
    await brief.getByText(/28\.4%/).waitFor();
    await brief.getByText('待收录 2',{exact:true}).waitFor();
    assert.doesNotMatch(await brief.innerText(),/私密样本|归因数据仍在复核|批注提到|来源结构/);
    await check();await shot('morning');
    const copy=q('[data-vb="copy"]');
    await copy.click();await page.getByText(/本页简报已复制/).waitFor();
    const text=await page.evaluate(()=>navigator.clipboard.readText());
    assert.match(text,/SID 宏平均/);assert.match(text,/3 条未关联/);
    assert.doesNotMatch(text,/批注提到|归因数据仍在复核|可能受|先复查|A1|B2|私密样本|sample-job/);
    await q('[aria-label=简报项目范围]').selectOption('running');
    await brief.getByText(/28\.4%/).waitFor();
    assert.equal(await q('.vb-row').count(),1);
    await q('.vb-actions a[href$="/experiments"]').first().click();
    const analysis=q('[data-vb-slot]');
    await analysis.getByText('28.4%').waitFor();await check();await shot('analysis');
    assert.match(await analysis.innerText(),/审计 · 合并加权/);
    assert.match(await analysis.innerText(),/跨组冲突 0 条/);
    await q('[aria-label=查看历次分析]').selectOption({index:1});
    assert.match(await analysis.innerText(),/仅发现分区/);
    assert.doesNotMatch(await analysis.innerText(),/28\.4%/);
    await q('[aria-label=查看历次分析]').selectOption({index:0});
    await analysis.getByText('28.4%').waitFor();
    await page.setViewportSize({width:390,height:844});
    await check();await shot('analysis-mobile');
    await page.goto(url+'/?edition=v2#projects/morning');
    await brief.getByText(/28\.4%/).waitFor();await check();await shot('morning-mobile');
    const changed={...result,analysisId:'data-delay',generatedAt:new Date().toISOString(),
      facts:[],qualityChecks:[],inferences:[],provenance:{...result.provenance,coverage:'pending',dataThrough:null},
      limitations:['水位校验中'],recommendations:[]};
    await client.analysis(snapshot,changed);
    await copy.click();await page.getByText(/内容有更新/).waitFor();
    assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),text);
    assert.match(await brief.innerText(),/水位校验中/);
    assert.doesNotMatch(await brief.innerText(),/28\.4%/);
    await check();
    assert.equal((await owner('/api/workspace')).revision,1);
    assert.deepEqual(requests.filter(r=>r[0]!=='GET'),[]);
    console.log('PASS morning page → reviewed copy → current analysis → pending history, fresh check, no mutation, desktop and mobile');
    const count=requests.length;
    await page.goto(url+'/?edition=v2&demo=hive#projects/morning');
    await brief.getByText(/25\.3%/).waitFor();await check();
    assert.equal(requests.length,count);
    console.log('PASS isolated public rehearsal, no connector access');
  }catch(error){
    console.log(errors,await q('#project-space').innerText().catch(()=>''));await shot('failure');throw error;
  }finally{await browser.close();}
}
import('../../adapters/project/check.mjs').then(m=>m.rehearseProject(verify)).catch(e=>{console.error(e);process.exitCode=1;});

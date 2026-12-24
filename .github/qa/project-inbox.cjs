// Localhost only. The app and both credentials are disposable; no IM network calls.
const {chromium}=require('playwright-core');
const {join,resolve}=require('node:path');
const {existsSync,mkdtempSync,rmSync,mkdirSync}=require('node:fs');
const {spawn}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const {tmpdir}=require('node:os');
const {once}=require('node:events');
const assert=require('node:assert/strict');
async function main(){
  const {listenInfoflow}=await import('../../adapters/infoflow/bridge.mjs');
  const dir=mkdtempSync(join(tmpdir(),'agent-')),token=randomUUID(),password=randomUUID();
  const out=resolve(process.argv[2]||'outputs/qa/inbox');mkdirSync(out,{recursive:true});
  const app=spawn(process.execPath,['server/local.mjs'],{cwd:resolve(__dirname,'../..'),env:{DATA_DIR:dir,PORT:'0',
    FLOWDESK_OWNER_PASSWORD:password,FLOWDESK_AGENT_CONNECTORS:JSON.stringify([{company:'default',id:'chat',label:'如流 · 测试群',token,demandIds:['1001'],actions:['schedule.update','demand.status','experiment.groups','memory.propose']}])}});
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
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    page.setDefaultTimeout(6000);
    await page.route('**/*',r=>new URL(r.request().url()).origin===url?r.continue():r.abort());
    await page.goto(url+'/#company/agent');
    const inbox=page.locator('#project-inbox');
    await page.locator('[data-inbox-settings]').click();
    await inbox.getByText('启用接入',{exact:true}).click();
    await inbox.getByText('停用接入',{exact:true}).waitFor();
    await inbox.locator('[data-dismiss]').click();
    const log=[];
    const emit=listenInfoflow({on(){}},{company:'default',url,appId:'offline',appSecret:'unused',token,
      botId:'90',groups:[{id:'101',senders:['author'],observations:true}]},fetch,s=>log.push(s));
    const message={data:{chatType:'group',msgType:'mixed',raw:{groupid:101,message:{
      header:{fromuserid:'author',messageid:'event-1',servertime:Date.now()},body:[
        {type:'AT',robotid:90},{type:'TEXT',content:'AD-1001 研发改到 2026年12月22日至24日，预计25日上线'}]}}}};
    await emit(message);await emit(message);assert.deepEqual(log,['proposed','replayed']);
    assert.equal((await query()).revision,1);
    await page.goto(url+'/#home');await page.reload();
    await page.locator('.top [data-inbox]').filter({hasText:'1'}).click();
    await inbox.locator('[data-pi=revise]').waitFor();
    await page.screenshot({path:join(out,'review.png')});
    await page.setViewportSize({width:390,height:844});
    assert.ok(await inbox.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await page.screenshot({path:join(out,'mobile.png')});
    await page.setViewportSize({width:1360,height:840});
    await inbox.locator('[data-pi=revise]').click();
    await inbox.locator('[name=planEnd]').fill('2026-12-25');
    await inbox.getByText('生成待确认预览').click();
    await inbox.getByText('2026-12-25',{exact:true}).waitFor();
    assert.equal((await query()).revision,1);
    await inbox.locator('[data-pi=approve]').click();
    await inbox.getByText(/排期已更新/).waitFor();
    const next=await query();
    assert.equal(next.revision,2);
    assert.equal(next.records.demands[0].planEnd,'2026-12-25');
    assert.equal(next.records.demands[0].state,'待排期');
    await inbox.locator('[data-tab=history]').click();
    await inbox.locator('summary').click();
    await inbox.getByText(/于 .*调整/).waitFor();
    await page.screenshot({path:join(out,'history.png')});
    await inbox.locator('[data-pi=detail]').click();
    await page.locator('#detail [data-inbox]').click();
    await inbox.locator('[data-pi=create]').click();
    await inbox.locator('[name=paste]').fill('研发排期 2026 年 12 月 26 日至 28 日');
    assert.equal(await inbox.locator('[name=planEnd]').inputValue(),'2026-12-28');
    await inbox.getByText('生成待确认预览').click();
    await inbox.locator('[data-pi=reject]').click();
    await inbox.getByText(/已忽略建议/).waitFor();
    assert.equal((await query()).revision,2);
    await inbox.locator('[data-pi=create]').click();
    await inbox.locator('[name=paste]').fill('状态改为实验中');
    await inbox.getByText('生成待确认预览').click();
    await inbox.getByText('确认更新状态').click();
    await inbox.getByText(/需求状态已更新/).waitFor();
    assert.equal((await query()).records.demands[0].state,'实验中');
    message.data.raw.message.header.messageid='event-2';
    message.data.raw.message.body[1].content='AD-1001 第1段 2020-11-22 实验组 SID=b1,b2 流量=40%；对照组 流量=60% 原因 调整分流';
    await emit(message);assert.equal(log.at(-1),'proposed');
    await inbox.locator('[data-pi=refresh]').click();
    await inbox.getByText('确认切换分段').waitFor();
    await page.screenshot({path:join(out,'experiment.png')});
    await inbox.locator('[data-pi=revise]').click();
    assert.equal(await inbox.locator('[name=sid1]').inputValue(),'b1,b2');
    await inbox.locator('[name=share1]').fill('35');
    await inbox.getByText('生成待确认预览').click();
    await inbox.getByText('35%',{exact:true}).waitFor();
    assert.equal((await query()).revision,3);
    await inbox.getByText('确认切换分段').click();
    await inbox.getByText(/计划流量已更新/).waitFor();
    const saved=(await query()).records.demands[0];
    assert.equal(saved.segmentHistory[0].sid,'b');
    assert.equal(saved.sid,'b1,b2');
    assert.equal(saved.experimentArms[1].share,35);
    assert.equal(saved.expStart,'2020-11-23');
    const prior=(await query()).revision;
    message.data.raw.message.header.messageid='event-3';
    message.data.raw.message.body[1].content='AD-1001 记阻塞：广告回传还在核对，等端上确认';
    await emit(message);await emit(message);assert.deepEqual(log.slice(-2),['proposed','replayed']);
    await page.goto(url+'/?edition=v2#projects/1001');
    const cue=page.locator('[data-va-inline] [data-kind=intake]');
    await cue.waitFor();
    assert.doesNotMatch(await page.locator('#project-space').innerText(),/广告回传还在核对/);
    await cue.locator('[data-va=act]').click();
    const intake=page.locator('.vi-dialog[open]');
    assert.match(await intake.locator('textarea').inputValue(),/广告回传/);
    assert.equal(await intake.locator('[name=kind]').inputValue(),'blocker');
    await page.screenshot({path:join(out,'memory-receive.png')});
    await intake.locator('textarea').fill('广告回传卡在端上确认');
    await intake.locator('details summary').click();
    await intake.locator('details').getByText(/等端上确认/).waitFor();
    await intake.locator('[type=submit]').click();
    await page.locator('.v-priority').getByText(/卡在端上确认/).waitFor();
    await page.locator('.v-tabs [href$="/memory"]').click();
    const approved=page.locator('.vm-note').filter({hasText:'广告回传卡在端上确认'});
    await approved.getByText(/群消息.*如流.*收录时有调整/).waitFor();
    await page.reload();await approved.waitFor();
    assert.equal(await page.locator('[data-intake]:visible').count(),0);
    assert.equal((await query()).revision,prior);
    await page.screenshot({path:join(out,'memory-saved.png')});
    console.log('PASS opt-in InfoFlow event → private review → edited memory via real localhost API, no workspace write');
    const originalId=await approved.getAttribute('data-record');
    message.data.raw.message.header.messageid='event-4';
    message.data.raw.message.header.servertime=Date.now();
    message.data.raw.message.body[1].content='AD-1001 记进展：广告回传已恢复，端上已确认。';
    await emit(message);assert.equal(log.at(-1),'proposed');
    await page.reload();
    await approved.waitFor();
    await page.locator('.vm-library [data-intake]').click();
    const choice=intake.locator('[data-resolution] input');
    await choice.waitFor();assert.equal(await choice.isChecked(),false);
    await choice.check();
    await intake.getByRole('button',{name:'确认解决'}).waitFor();
    await page.screenshot({path:join(out,'memory-reply.png')});
    await intake.locator('[type=submit]').click();
    await approved.getByText(/根据群消息确认解决/).waitFor();
    await emit(message);assert.equal(log.at(-1),'replayed');
    await page.reload();
    await approved.getByText(/广告回传已恢复/).waitFor();
    assert.equal(await approved.getAttribute('data-record'),originalId);
    assert.equal(await page.locator('.vm-note').count(),1);
    assert.equal(await page.locator('[data-intake]:visible').count(),0);
    assert.equal((await query()).revision,prior);
    await page.screenshot({path:join(out,'memory-resolved.png')});
    console.log('PASS InfoFlow recovery requires confirmation, appends a second version with both sources, and ignores replay');
    // Rehearsal uses the normal DOM and production confirmation flow but never calls a writable API.
    const network=[];
    page.on('request',r=>{if(r.method()!=='GET'||r.url().includes('/api/agent/v1/'))network.push([r.method(),new URL(r.url()).pathname]);});
    await page.goto(url+'/?demo=hive&inbox=ruliu');
    await inbox.locator('blockquote').first().waitFor();
    assert.equal(await inbox.locator('blockquote').count(),3);
    await page.screenshot({path:join(out,'ruliu.png')});
    await inbox.locator('[data-pi=approve]').first().click();
    await inbox.getByText(/AD-1009 需求状态已更新/).waitFor();
    for(const id of ['1001','1002']){
      await inbox.locator('[data-pi=approve]').first().click();
      await inbox.getByText(new RegExp('AD-'+id+' SID 与计划流量已更新')).waitFor();
    }
    await inbox.locator('[data-tab=history]').click();
    await inbox.locator('article').filter({hasText:'AD-1001'}).locator('[data-pi=detail]').click();
    await page.locator('#detail [data-agent-chat]').click();
    await inbox.locator('[data-talk=groups]').click();
    await inbox.locator('[role=log]').getByText(/SID B3/).waitFor();
    await page.screenshot({path:join(out,'chat.png')});
    await page.setViewportSize({width:390,height:844});
    await page.screenshot({path:join(out,'chat-mobile.png')});
    assert.ok(await inbox.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await inbox.locator('textarea').fill('状态改为暂停');
    await inbox.locator('textarea').press('Enter');
    await inbox.locator('[data-pi=approve]').click();
    await inbox.getByText(/AD-1001 需求状态已更新/).waitFor();
    await page.reload();
    await inbox.locator('blockquote').first().waitFor();
    assert.equal(await inbox.locator('blockquote').count(),3);
    assert.deepEqual(network.filter(([,p])=>/^\/api\/(agent|workspace|assistant)/.test(p)),[]);
    assert.equal((await query()).revision,4);

    assert.deepEqual(errors,[]);
    console.log('PASS isolated app, authenticated activation, replay, mobile, revise, approve, history, detail, paste, ignore, status, SID, traffic shares and project chat rehearsal');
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

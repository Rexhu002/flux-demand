// Offline #44 full-site & AD-2304 workspace experience verification.
// Disposable SQLite + loopback-only Chromium; zero external calls, zero real company data.
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {spawn}=require('node:child_process');
const {existsSync,mkdirSync,mkdtempSync,rmSync,writeFileSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join,resolve}=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const {chromium}=require('playwright-core');

async function main(){
  const {provision,setup}=await import('../../tools/project-rehearsal.mjs');
  const {prepareTrial}=await import('../../tools/workspace-trial.mjs');
  const {projectClient}=await import('../../adapters/project/client.mjs');
  const root=process.cwd(),projectId=2304,scenario=setup(false);
  const out=resolve(process.argv[2]||'outputs/qa/audit-after');
  mkdirSync(out,{recursive:true});
  const dir=mkdtempSync(join(tmpdir(),'flowdesk-wx-'));
  const dirMember=mkdtempSync(join(tmpdir(),'flowdesk-wx-member-'));
  const executablePath=[process.env.CHROME_BIN,'/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'].find(p=>p&&existsSync(p));
  const password=crypto.randomUUID(),proxyKey=crypto.randomUUID(),errors=[],forbiddenRequests=[];
  const apps=[
    {id:'sample',label:'模拟分析',route:'agent',provider:'dashboard'},
    {id:'other',label:'模拟观测',route:'code',provider:'records'},
    {id:'third',label:'备选核查',route:'code',provider:'backup'}
  ].map(a=>({
    company:'default',id:a.id,token:crypto.randomUUID(),label:a.label,demandIds:scenario.ids,
    actions:['project.context.read','analysis.submit'],
    leadSource:{route:a.route,provider:a.provider,skillId:'quality-check',skillVersion:'1',
      definition:'qualified-v1',attribution:'week-v1',upstreams:[a.id+'-demo']}
  }));
  const server=spawn(process.execPath,['server/local.mjs'],{env:{
    HOST:'127.0.0.1',PORT:'0',DATA_DIR:dir,FLOWDESK_OWNER_PASSWORD:password,
    FLOWDESK_REVIEW_INTERVAL_MS:'1000',FLOWDESK_AGENT_CONNECTORS:JSON.stringify(apps)
  }});
  server.stderr.resume();
  let browser,memberServer;
  try{
    const [banner]=await once(server.stdout,'data',{signal:AbortSignal.timeout(15000)});
    const url='http://'+String(banner).match(/127\.0\.0\.1:\d+/)[0];
    const config={url,root,password,token:apps[0].token,scenario,signal:AbortSignal.timeout(120000)};
    const {request}=await provision({...config,sampleMember:true});
    const trial=await prepareTrial({...config,request,projectId});
    const load=()=>request('/api/workspace');
    const row=(await load()).records.demands.find(d=>d.id===projectId);
    const dates=[...new Set(row.sidDaily.map(d=>d.date))].sort();
    const save=async v=>request('/api/workspace',{revision:(await load()).revision,changes:[{c:'demands',k:String(projectId),v}]});
    const connectorUrl='/api/agent/v1/connectors?company=default';
    const enableConnector=async(id,enabled)=>{
      const {generation}=(await request(connectorUrl)).connectors.find(c=>c.id===id);
      await request(connectorUrl,{connector:id,enabled,generation});
    };

    // Start with 2 paired days to test fast capture submit & 2/3 -> 3/3 review cue
    await save({...row,sidDaily:row.sidDaily.filter(d=>d.date!==dates[2])});

    browser=await chromium.launch({headless:true,executablePath});
    const page=await browser.newPage({
      httpCredentials:{username:'owner',password,origin:url},serviceWorkers:'block',
      locale:'zh-CN',timezoneId:'Asia/Shanghai',reducedMotion:'reduce',
      permissions:['clipboard-read','clipboard-write'],viewport:{width:1360,height:850}
    });
    page.setDefaultTimeout(15000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',r=>{
      const u=new URL(r.request().url());
      if(u.origin!==url)return r.abort();
      const auth=r.request().headers()['authorization']||'';
      if(/^Bearer\s+/i.test(auth)||u.searchParams.has('withIndex')||u.searchParams.has('exchange')||u.searchParams.has('span')){
        forbiddenRequests.push(u.pathname+u.search);
      }
      return r.continue();
    });
    const q=s=>page.locator(s),el=s=>q('[data-we-'+s+']');
    const seen=(l,re)=>l.filter({hasText:re}).first().waitFor();

    // 1. Fast capture submit race guard (clicking submit immediately before inspect() settles)
    await page.goto(url+'/?edition=v2#projects/2304');
    await q('.vm-form textarea').fill('这个实验先不放量，等满三个完整配对日再提醒我复核。');
    await seen(q('.vm-form [type=submit]'),/分项记下/);
    await q('.vm-form [type=submit]').click();
    await q('.vc-review[open] [type=submit]').click();
    await seen(q('.vc-saved'),/已记录 2 项/);
    await seen(q('[data-va-waiting]'),/2\/3/);

    // Complete 3rd day while closed so background review triggers
    await page.goto('about:blank');
    await save(row);
    await new Promise(r=>setTimeout(r,1400));

    // 2. Cross-surface roundtrip: #home inspector -> #projects/2304 -> return with scroll & focus
    await page.goto(url+'/?edition=v2#home');
    await q('[data-glance-view="table"]').waitFor();
    await q('[data-glance-view="table"]').click();
    const homeRowBtn=q('#demand-glance [data-glance-demand="2304"] [data-desk-select]').first();
    await homeRowBtn.click();
    const enterFromHome=q('#home-inspector [data-id="2304"]');
    await enterFromHome.waitFor();
    await page.evaluate(()=>window.scrollTo({top:180,behavior:'instant'}));
    const homeScrollBefore=await page.evaluate(()=>Math.round(window.scrollY));
    await page.screenshot({path:join(out,'01-after-home-enter-project-1360.png'),animations:'disabled'});
    await enterFromHome.click();
    await q('.v-crumb [data-v2="origin-back"]').filter({hasText:'返回全局概览'}).waitFor();
    // Ensure .v-crumb a strict single match is preserved
    assert.equal(await q('.v-crumb a').count(),1);
    await q('.v-crumb [data-v2="origin-back"]').click();
    await q('#home-inspector [data-id="2304"]').waitFor();
    const homeScrollAfter=await page.evaluate(()=>Math.round(window.scrollY));
    assert.ok(Math.abs(homeScrollAfter-homeScrollBefore)<=8,`expected home scroll ~${homeScrollBefore}, got ${homeScrollAfter}`);

    // Demand pool roundtrip with search filter + modal focus restoration
    await page.goto(url+'/?edition=v2#demands');
    await q('#search').fill('推荐卡排序');
    const poolItem=q('#request-pool button.title-value[data-id="2304"]');
    await poolItem.waitFor();
    const createBtn=q('#create');
    await createBtn.focus();
    await createBtn.click();
    await q('#detail[open]').waitFor();
    await page.keyboard.press('Escape');
    await page.waitForFunction(()=>!document.querySelector('#detail[open]')&&document.activeElement?.id==='create');
    await poolItem.click();
    await q('.v-crumb [data-v2="origin-back"]').filter({hasText:'返回需求池'}).waitFor();
    await q('.v-crumb [data-v2="origin-back"]').click();
    await q('#request-pool button.title-value[data-id="2304"]').waitFor();
    assert.equal(await q('#search').inputValue(),'推荐卡排序');
    console.log('PASS cross-surface roundtrip (#home & #demands <-> #projects/2304) and modal focus restoration');

    // 3. Project Overview above-the-fold, schedule in header, inline review context, and 0-jump PRD preview
    await page.goto(url+'/?edition=v2#projects/2304');
    await seen(q('[data-va-inline]'),/先不放量/);
    await seen(q('[data-va-inline]'),/三个完整配对日/);
    assert.equal(await q('[data-va-inline] [data-va="evidence"]').getAttribute('aria-expanded'),'false');
    assert.match(await q('.v-heading .v-meta').innerText(),/排期|观察期/);
    const docCardTop=await q('[data-vw-project="2304"]').evaluate(n=>Math.round(n.getBoundingClientRect().top));
    assert.ok(docCardTop<820,`expected 项目文档 card above 850px fold, got top=${docCardTop}`);
    await q('[data-vw-preview="sample-ranking"] > summary').click();
    await seen(q('[data-vw-preview="sample-ranking"] .vw-inline-body'),/推荐卡排序|验证/);
    await page.screenshot({path:join(out,'02-after-overview-above-fold-1360.png'),animations:'disabled'});
    console.log('PASS overview above-the-fold PRD card (top='+docCardTop+'px), inline PRD preview, and inline review context');

    // 4. Experiments context bar, 1-click explorer open, 3d vs 2d chat/table sync
    await q('.v-tabs a[href="#projects/2304/experiments"]').click();
    await seen(q('.v-exp-context'),/分组配置/);
    await seen(q('.v-exp-context'),/查看方案.*v2/);
    assert.equal(await q('[data-ws-explorer="2304"]').evaluate(n=>n.open),false);
    await q('[data-v2="open-explorer"]').click();
    await seen(el('chat-log'),/配对 3 天.*默认完整范围/);
    await el('chat-input').fill('排除 '+dates[1]);
    await el('chat-input').press('Enter');
    await seen(el('chat-log'),/配对 2 天.*探索性筛选/);
    assert.ok(await el('ex').nth(1).isChecked());
    await page.screenshot({path:join(out,'03-after-experiments-3d-vs-2d-1360.png'),animations:'disabled'});

    // 5. #54 ws.leadChecks (10 questions across 2 pages, choose 3 sources, recentChange, registered lineage.check, 409 reload)
    await enableConnector('other',true);
    await enableConnector('third',true);
    const submitLead=async(app,qId,qLabel,validFn,skillId='quality-check',genOffsetMs=0)=>{
      const writer=projectClient({...app,url}),ctx=await writer.context(String(projectId)),e=ctx.experiment;
      const leadDays=dates.map(date=>({date,unlinked:0,duplicates:0,conflicts:0,
        groups:Object.fromEntries(e.arms.map(({id},j)=>{
          const {spend,deep}=row.sidDaily.find(d=>d.date===date&&d.sid===row.experimentArms[j].sid);
          return [id,{spend,deep,valid:validFn(j,date)}];
        }))}));
      await writer.analysis(ctx,{
        schemaVersion:1,demandId:String(projectId),analysisId:crypto.randomUUID(),
        segment:e.segment,configVersion:e.configVersion,generatedAt:new Date(Date.now()+genOffsetMs).toISOString(),
        skill:{id:skillId,version:'1'},question:{id:qId,label:qLabel},
        scope:{...e.ordinary,placements:e.placements,armIds:e.arms.map(a=>a.id),aggregation:'group_sum'},
        provenance:{provider:app.leadSource.provider,jobRef:'sim-job',coverage:'complete',dataThrough:dates[2]},
        facts:[{key:'other',label:'模拟样本',unit:'个',values:{'arm-1':10,'arm-2':11}}],
        leadDays,qualityChecks:[{key:'dedup',label:'残余重复',unit:'条',status:'ok',value:0}],
        limitations:[],inferences:[],recommendations:[]
      });
    };

    // Primary divergent question with single-source revision history (recentChange)
    await submitLead(apps[0],'quality','有效线索',j=>j?6:6,'quality-check',-20000);
    await submitLead(apps[1],'quality','有效线索',j=>j?5:6,'quality-check',-19000);
    await submitLead(apps[0],'quality','有效线索',j=>j?8:6,'quality-check',-10000); // diverged recentChange on source 0!
    // Multi-source 'choose' question (3 distinct skills/sources)
    await submitLead(apps[0],'q-choose','多路线索候选',j=>j?7:6,'quality-check',-9000);
    await submitLead(apps[1],'q-choose','多路线索候选',j=>j?5:6,'quality-check',-8000);
    await submitLead(apps[2],'q-choose','多路线索候选',j=>j?6:6,'backup-skill',-7000);
    // 8 matched questions so total = 10 (> 8 page size -> page 1 & page 2!)
    for(let k=1;k<=8;k++){
      await submitLead(apps[0],'q-match-'+k,'线索核查项 '+k,j=>j?7:6,'quality-check',-6000+k*100);
      await submitLead(apps[1],'q-match-'+k,'线索核查项 '+k,j=>j?7:6,'quality-check',-5950+k*100);
    }

    await el('leads').click();
    await seen(el('lead-panel'),/本段普通实验线索问题清单/);
    await seen(el('lead-panel'),/已读 8 \/ 共 10 题/);
    // Simulate 409 conflict on next-page read first, then reload cleanly
    await page.route(u=>u.pathname==='/api/agent/v1/analysis-results'&&u.searchParams.get('view')==='lead-checks'&&u.searchParams.get('page')==='2',
      r=>r.fulfill({status:409,json:{error:'翻页版本已过期'}}),{times:1});
    await el('lead-more').click();
    await seen(el('lead-panel'),/409/);
    await el('lead-panel').evaluate(n=>n.scrollIntoView({block:'start',behavior:'instant'}));
    await page.screenshot({path:join(out,'08-after-failure-recovery-409-503-1360.png'),animations:'disabled'});
    await el('lead-reload').click();
    await seen(el('lead-panel'),/已读 8 \/ 共 10 题/);
    await el('lead-more').click();
    await seen(el('lead-panel'),/已读 10 \/ 共 10 题/);
    // Verify recentChange single-source notice & registered route labels & opposite directions
    await el('lead-q').filter({hasText:/当前核对本题|按当前筛选核对本题/}).first();
    await q('[data-we-lead-q="quality"]').click();
    await seen(el('lead-panel'),/方向相反/);
    await seen(el('lead-panel'),/单路更新后出现分歧|单路发生数值/);
    await seen(el('lead-panel'),/Agent 查询/);
    await seen(el('lead-panel'),/成本下降 · 正向/);
    await seen(el('lead-panel'),/成本上升 · 风险/);
    await seen(el('lead-panel'),/上游独立性：未核实/);
    const adLeadText=await q('.ws-lead-card').innerText();
    const expectedLineage='已登记 Agent 查询和固定代码两条路径，线索定义和归因规则一致。登记的上游未重合，实际独立性仍需核实。';
    assert.equal(adLeadText.split(expectedLineage).length-1,1,'lineage note must appear once in .ws-lead-card');
    await q('.ws-lead-card').evaluate(n=>n.scrollIntoView({block:'center',behavior:'instant'}));
    await page.screenshot({path:join(out,'04-after-leads-divergence-catalog-1360.png'),animations:'disabled'});

    // Verify 'choose' question manual source selection
    await q('[data-we-lead-q="q-choose"]').click();
    await el('pair').waitFor();
    const pairSelects=el('lead-panel').locator('select');
    assert.equal(await pairSelects.count(),2);
    await el('pair').click();
    await seen(el('lead-panel'),/两路有效线索核对 · 多路线索候选/);

    // Switch back to 'quality' opposite-direction question and quote into weekly draft
    await q('[data-we-lead-q="quality"]').click();
    await seen(el('lead-panel'),/方向相反/);
    await el('quote-leads').click();
    await seen(el('weekly'),/两路有效线索核对/);
    const personalNote='本人判断 · 先核实埋点归因再决定放量';
    await el('weekly-note').fill(personalNote);
    await el('weekly-save').click();
    await seen(el('weekly'),/已存入个人草稿/);
    await el('weekly').evaluate(n=>n.scrollIntoView({block:'start',behavior:'instant'}));
    await page.screenshot({path:join(out,'05-after-weekly-before-correction-1360.png'),animations:'disabled'});
    console.log('PASS #54 ws.leadChecks 10-question pagination, 409 recovery, choose manual pair, recentChange, and registered lineage');

    // 6. P0 Fix Verification: upstream experiment correction while weekly draft holds pinned leadReceipts!
    await trial.command('correct');
    await el('weekly-recheck').click();
    await seen(el('weekly-status'),/上游数据已订正/);
    await q('[data-we-weekly-diff]').waitFor();
    await el('weekly-apply').waitFor();
    await el('weekly-dismiss').waitFor();
    assert.match(await q('[data-we-weekly-diff]').innerText(),/\+19(\.00)?%/);
    await el('weekly').evaluate(n=>n.scrollIntoView({block:'start',behavior:'instant'}));
    await page.screenshot({path:join(out,'06-after-weekly-after-correction-preview-1360.png'),animations:'disabled'});

    // Test '暂不更新（保留原稿）' first
    await el('weekly-dismiss').click();
    await seen(el('weekly-status'),/已保留当前原稿/);
    assert.equal(await el('weekly-note').inputValue(),personalNote);
    assert.equal(await el('weekly-apply').count(),0);

    // Re-check and apply update preserving handwritten note
    await el('weekly-recheck').click();
    await el('weekly-apply').waitFor();
    await el('weekly-apply').click();
    await seen(el('weekly-status'),/手写补充已完整保留/);
    assert.match(await el('weekly').locator('pre').innerText(),/\+19\.00%/);
    assert.equal(await el('weekly-note').inputValue(),personalNote);
    await el('weekly-save').click();
    await seen(el('weekly-status'),/已存入个人草稿/);
    await el('weekly').evaluate(n=>n.scrollIntoView({block:'start',behavior:'instant'}));
    await page.screenshot({path:join(out,'07-after-weekly-updated-note-kept-1360.png'),animations:'disabled'});
    console.log('PASS P0 weekly draft + leadReceipts upstream correction diff preview, dismiss, apply, and note preservation');

    // 7. Responsive matrix (1360, 1024, 390, 320 px), 125% & 200% font scaling, and 4 skins
    for(const skin of ['classic','bay','iris','amber']){
      await page.evaluate(s=>{
        if(s==='classic')document.documentElement.removeAttribute('data-skin');
        else document.documentElement.setAttribute('data-skin',s);
      },skin);
      for(const width of [1360,1024,390,320]){
        await page.setViewportSize({width,height:850});
        const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth);
        assert.ok(overflow<=2,`overflow ${overflow}px at width=${width} skin=${skin}`);
        if(skin==='iris'&&width===320){
          await page.screenshot({path:join(out,'10-after-mobile-320-iris.png'),animations:'disabled'});
        }
      }
    }
    for(const [scaleLabel,px] of [['125%','20px'],['200%','32px']]){
      await page.setViewportSize({width:1360,height:850});
      await page.evaluate(size=>{document.documentElement.style.fontSize=size;},px);
      const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-document.documentElement.clientWidth);
      assert.ok(overflow<=2,`overflow ${overflow}px at font scale ${scaleLabel}`);
    }
    await page.evaluate(()=>{document.documentElement.style.fontSize='';document.documentElement.removeAttribute('data-skin');});
    await page.setViewportSize({width:1360,height:850});

    // 8. Assigned read-only member verification (accurate latestDay status instead of misleading '等待完整日数据')
    require('node:fs').cpSync(dir,dirMember,{recursive:true});
    memberServer=spawn(process.execPath,['server/local.mjs'],{env:{
      HOST:'127.0.0.1',PORT:'0',DATA_DIR:dirMember,FLOWDESK_PROXY_KEY:proxyKey,FLOWDESK_OWNER_SUBJECT:'owner'
    }});
    memberServer.stderr.resume();
    const [mBanner]=await once(memberServer.stdout,'data',{signal:AbortSignal.timeout(15000)});
    const mUrl='http://'+String(mBanner).match(/127\.0\.0\.1:\d+/)[0];
    const memberCtx=await browser.newContext({
      viewport:{width:1360,height:850},locale:'zh-CN',timezoneId:'Asia/Shanghai',reducedMotion:'reduce',
      extraHTTPHeaders:{'x-flowdesk-proxy-key':proxyKey,'x-flowdesk-subject':'sample-2304','x-flowdesk-name':'Sample Member'}
    });
    const memberPage=await memberCtx.newPage();
    memberPage.on('pageerror',e=>errors.push('member:'+e.message));
    await memberPage.route('**/*',r=>new URL(r.request().url()).origin===mUrl?r.continue():r.abort());
    await memberPage.goto(mUrl+'/#demands');
    await memberPage.locator('#member-workspace:not([hidden])').waitFor();
    const memberText=await memberPage.locator('#member-workspace').innerText();
    assert.match(memberText,/工作区最近出数/);
    assert.doesNotMatch(memberText,/等待完整日数据/);
    assert.equal(await memberPage.locator('#member-workspace #create, #member-workspace [data-edit-demand]').count(),0);
    await memberPage.screenshot({path:join(out,'09-after-member-readonly-1360.png'),animations:'disabled'});
    await memberCtx.close();

    assert.deepEqual(forbiddenRequests,[],'browser must never send app tokens or standalone handoff/scan params');
    assert.deepEqual(errors,[],'zero uncaught page errors');
    const reworkSummary={
      reviewPlan:await verifyReviewPlanBinding(executablePath),
      leadAndArms:await verifyLeadCatalogAndArms(executablePath)
    };
    writeFileSync(join(out,'after-report.json'),JSON.stringify({
      docCardTop,homeScrollBefore,homeScrollAfter,checkedQuestions:10,skins:['classic','bay','iris','amber'],
      widths:[1360,1024,390,320],fontScales:['100%','125%','200%'],reworkSummary,forbiddenRequests,errors
    },null,2));
    console.log('PASS read-only member accuracy, 4 widths, 125%/200% font scales, 4 skins, rework regressions, and zero forbidden browser requests');
  }finally{
    await browser?.close();
    for(const proc of [server,memberServer]){
      if(proc&&proc.exitCode===null&&proc.signalCode===null){
        const stopped=once(proc,'exit');proc.kill();await stopped;
      }
    }
    rmSync(dir,{recursive:true,force:true});
    rmSync(dirMember,{recursive:true,force:true});
  }
}

// P1.1 regression: conditional reviewPlan binding under slow network (3.8s) with edit lock,
// cancel-before-response guard, timeout (>5s) retry with text preserved, and explicit note-only opt-out.
async function verifyReviewPlanBinding(executablePath){
  const {experiment,day}=await import('../../tests/review-fixture.mjs');
  const {projectClient}=await import('../../adapters/project/client.mjs');
  const dir=mkdtempSync(join(tmpdir(),'flowdesk-wx-rev-'));
  const password=crypto.randomUUID(),errors=[];
  const source={id:'quality-app',token:crypto.randomUUID(),company:'default',label:'线索质量核查',
    demandIds:['1','2','3'],actions:['project.context.read','analysis.submit']};
  const policy={type:'lead_dedup',connector:source.id,skill:'quality',version:'1',question:'lead-quality',
    provider:'fixture',aggregation:'group_sum',check:'duplicates_left',unit:'条',maxAgeMinutes:60,
    notBefore:'2025-01-01T00:00:00.000Z'};
  const server=spawn(process.execPath,['server/local.mjs'],{env:{
    HOST:'127.0.0.1',PORT:'0',DATA_DIR:dir,FLOWDESK_OWNER_PASSWORD:password,
    FLOWDESK_REVIEW_INTERVAL_MS:'1000',FLOWDESK_AGENT_CONNECTORS:JSON.stringify([source]),
    FLOWDESK_REVIEW_CHECKS:JSON.stringify({default:policy})
  }});
  server.stderr.on('data',b=>errors.push(String(b)));
  let browser,db;
  try{
    const [banner]=await once(server.stdout,'data',{signal:AbortSignal.timeout(15000)});
    const base='http://'+String(banner).match(/127\.0\.0\.1:\d+/)[0];
    const auth='Basic '+Buffer.from('owner:'+password).toString('base64');
    const post=async(path,body)=>{
      const res=await fetch(base+path,{method:'POST',headers:{authorization:auth,'content-type':'application/json'},
        body:JSON.stringify(body)});
      const raw=await res.text();
      assert.equal(res.status,200,raw);
      return JSON.parse(raw);
    };
    const r1=experiment({last:7,places:['卡片']});
    const r2={...experiment({last:7,places:['卡片']}),id:2,title:'慢网核对排序'};
    const r3={...experiment({last:7,places:['卡片']}),id:3,title:'慢网取消核对'};
    await post('/api/workspace',{revision:0,changes:[{c:'demands',k:'1',v:r1},{c:'demands',k:'2',v:r2},{c:'demands',k:'3',v:r3}]});
    await post('/api/agent/v1/connectors',{connector:source.id,enabled:true,generation:''});
    const client=projectClient({url:base,company:source.company,token:source.token});
    const report=async(demandId,status,value)=>{
      const snapshot=await client.context(String(demandId)),e=snapshot.experiment;
      return client.analysis(snapshot,{schemaVersion:1,analysisId:crypto.randomUUID(),demandId:String(demandId),
        segment:e.segment,configVersion:e.configVersion,generatedAt:new Date().toISOString(),
        skill:{id:policy.skill,version:policy.version},question:{id:policy.question,label:'有效线索核查'},
        scope:{...e.ordinary,placements:e.placements,armIds:e.arms.map(a=>a.id),aggregation:policy.aggregation},
        provenance:{provider:policy.provider,jobRef:'sample',coverage:'complete',dataThrough:day(7)},
        facts:[{key:'valid',label:'有效线索数量',unit:'条',values:Object.fromEntries(e.arms.map((a,i)=>[a.id,25+i]))}],
        qualityChecks:[{key:policy.check,label:'残留重复线索',value,unit:policy.unit,status}],
        limitations:[],inferences:[],recommendations:[]});
    };
    await report(1,'review',2);
    await report(2,'review',2);
    await report(3,'review',2);
    db=new DatabaseSync(join(dir,'flowdesk.sqlite'),{readOnly:true});
    const events=()=>db.prepare('SELECT count(*) n FROM project_review_events').get().n;
    const memories=d=>db.prepare("SELECT payload FROM project_memory WHERE demand=?").all(String(d)).map(r=>JSON.parse(r.payload));
    const compound='先不放量，等有效线索去重通过且干预后满三个完整日再提醒我复核';

    browser=await chromium.launch({headless:true,executablePath});
    const page=await browser.newPage({httpCredentials:{username:'owner',password,origin:base},
      locale:'zh-CN',timezoneId:'Asia/Shanghai',reducedMotion:'reduce',viewport:{width:1360,height:850}});
    page.setDefaultTimeout(15000);
    page.on('pageerror',e=>errors.push(e.message));
    const captureRequests=[];
    page.on('request',req=>{
      if(req.method()!=='POST')return;
      const u=new URL(req.url());
      if(u.pathname!=='/api/project-memory')return;
      try{
        const body=JSON.parse(req.postData()||'{}');
        if(body.op==='capture')captureRequests.push({id:u.searchParams.get('id'),body});
      }catch{}
    });
    const q=s=>page.locator(s);

    // Case A: >5s timeout -> keep dialog & text, unlock fields, offer retry or explicit note-only
    await page.route(u=>u.pathname==='/api/agent/v1/projects/1/review',async route=>{
      await new Promise(r=>setTimeout(r,6200));
      await route.abort().catch(()=>{});
    });
    await page.goto(base+'/?edition=v2#projects/1');
    await q('.vm-form textarea').fill(compound);
    await q('.vm-form [type=submit]').click();
    await q('.vc-review[open] [type=submit]').click();
    await q('.vc-review[open] [role=alert]').filter({hasText:/重试|仅记录，不提醒/}).waitFor({timeout:12000});
    assert.equal(await q('.vc-review[open]').count(),1);
    assert.equal(await q('.vc-review[open] [data-vc-note-only]').isVisible(),true);
    assert.match(await q('.vc-review[open] [type=submit]').innerText(),/重试核对并记下/);
    assert.equal(await q('.vc-review[open] textarea').first().isDisabled(),false,'fields must unlock after timeout');
    assert.equal(await q('.vc-review[open] textarea').first().inputValue(),'先不放量');
    assert.equal(await q('.vc-review[open] textarea').last().inputValue(),compound.split('，')[1]);
    assert.equal(memories(1).length,0);

    // Case B: explicit note-only saves with watchSilent=true and never creates an event
    await q('.vc-review[open] [data-vc-note-only]').click();
    await q('.vc-saved').filter({hasText:/已记录 2 项/}).waitFor();
    const m1=memories(1);
    assert.equal(m1.length,2);
    assert.ok(m1.every(p=>!p.watchCheck));
    assert.ok(m1.some(p=>p.watchSilent===true));
    await report(1,'ok',0);
    await new Promise(r=>setTimeout(r,1500));
    assert.equal(events(),0,'note-only record must never emit a review event');

    // Case C: 3.8s slow /review -> fields locked during check, unconfirmed edits blocked,
    // request body + SQLite + UI waiting range all match confirmed 3 days, then 0->1 event on pass
    await page.route(u=>u.pathname==='/api/agent/v1/projects/2/review',async route=>{
      await new Promise(r=>setTimeout(r,3800));
      await route.continue();
    });
    await page.goto(base+'/?edition=v2#projects/2');
    await q('.vm-form textarea').fill(compound);
    await q('.vm-form [type=submit]').click();
    await q('.vc-review[open] [type=submit]').click();
    await q('.vc-review[open] [type=submit]').filter({hasText:/正在核对复核条件/}).waitFor();
    assert.equal(await q('.vc-review[open] .vc-part input').first().isDisabled(),true);
    assert.equal(await q('.vc-review[open] .vc-part select').first().isDisabled(),true);
    assert.equal(await q('.vc-review[open] .vc-part textarea').last().isDisabled(),true);
    assert.equal(await q('.vc-review[open] .vr-plan input').isDisabled(),true);
    assert.equal(await q('.vc-review[open] [data-vc-note-only]').isDisabled(),false);
    assert.equal(await q('.vc-review[open] [data-vc-close]').last().isDisabled(),false);
    await page.keyboard.type('五个完整日');
    assert.match(await q('.vc-review[open] .vc-part textarea').last().inputValue(),/三个完整日/);
    await q('.vc-saved').filter({hasText:/已记录 2 项/}).waitFor({timeout:12000});
    const req2=captureRequests.filter(r=>r.id==='2');
    assert.equal(req2.length,1,'must emit exactly 1 capture request for project 2');
    assert.match(req2[0].body.parts[1].text,/三个完整日/);
    assert.doesNotMatch(req2[0].body.parts[1].text,/五个完整日/);
    assert.ok(typeof req2[0].body.reviewPlan==='string'&&req2[0].body.reviewPlan.length>0);
    const m2=memories(2);
    assert.equal(m2.length,2);
    const action2=m2.find(p=>p.kind==='action');
    assert.match(action2.text,/三个完整日/);
    assert.doesNotMatch(action2.text,/五个完整日/);
    assert.ok(typeof action2.watchCheck==='string'&&action2.watchCheck.length>0,'watchCheck must persist after 3.8s review read');
    await q('[data-va-waiting]').filter({hasText:/3\/3 天.*核查未通过/}).first().waitFor();
    assert.doesNotMatch(await q('[data-va-waiting]').first().innerText(),/3\/5/);

    // Case D: cancel during slow /review -> late response must never trigger a capture write
    let releaseReview3;
    const gate3=new Promise(r=>{releaseReview3=r;});
    await page.route(u=>u.pathname==='/api/agent/v1/projects/3/review',async route=>{
      await gate3;
      await route.continue().catch(()=>{});
    });
    await page.goto(base+'/?edition=v2#projects/3');
    await q('.vm-form textarea').fill(compound);
    await q('.vm-form [type=submit]').click();
    await q('.vc-review[open] [type=submit]').click();
    await q('.vc-review[open] [type=submit]').filter({hasText:/正在核对复核条件/}).waitFor();
    await q('.vc-review[open] [data-vc-close]').filter({hasText:'返回原文'}).click();
    await page.waitForFunction(()=>!document.querySelector('.vc-review[open]'));
    releaseReview3();
    await new Promise(r=>setTimeout(r,600));
    assert.equal(captureRequests.filter(r=>r.id==='3').length,0,'cancel during wait must emit 0 capture requests');
    assert.equal(memories(3).length,0,'cancel during wait must persist 0 project_memory rows');
    assert.equal(await q('.vm-form textarea').inputValue(),compound);

    await browser.close();browser=null;
    await new Promise(r=>setTimeout(r,1500));
    assert.equal(events(),0,'failed dedup must not emit a review event even with 3 paired days');
    await report(2,'ok',0);
    const deadline=Date.now()+12000;
    while(!events()&&Date.now()<deadline)await new Promise(r=>setTimeout(r,100));
    assert.equal(events(),1,'passing dedup after slow-network bind must emit exactly 1 review event');
    assert.deepEqual(errors,[],'reviewPlan regression must have zero page/server errors');
    console.log('PASS P1.1 reviewPlan timeout retry, explicit note-only (0 events), 3.8s edit-lock bind (0 -> 1 event), and cancel-during-wait (0 writes)');
    return {timeoutRetainedText:true,noteOnlyEvents:0,slowBindEventsAfterPass:1,editLockedDuringWait:true,cancelWrites:0};
  }finally{
    await browser?.close();
    db?.close();
    if(server.exitCode===null&&server.signalCode===null){
      const stopped=once(server,'exit');server.kill();await stopped;
    }
    rmSync(dir,{recursive:true,force:true});
  }
}

// P1.2 (waiting/choose 9-question pagination + 503 select preservation),
// P2.3 (planned split labels), P2.4 (verified arm names & stale fallback),
// and P2.5 (deduplicated lineage note).
async function verifyLeadCatalogAndArms(executablePath){
  const {projectClient}=await import('../../adapters/project/client.mjs');
  const dir=mkdtempSync(join(tmpdir(),'flowdesk-wx-lead-'));
  const password=crypto.randomUUID(),errors=[];
  const dates=['2025-01-01','2025-01-02','2025-01-03'];
  const apps=[
    {id:'sample',label:'模拟分析',route:'agent',provider:'dashboard'},
    {id:'other',label:'模拟观测',route:'code',provider:'records'},
    {id:'third',label:'备选核查',route:'code',provider:'backup'}
  ].map(a=>({
    company:'default',id:a.id,token:crypto.randomUUID(),label:a.label,demandIds:['1','2'],
    actions:['project.context.read','analysis.submit'],
    leadSource:{route:a.route,provider:a.provider,skillId:'quality-check',skillVersion:'1',
      definition:'qualified-v1',attribution:'week-v1',upstreams:[a.id+'-demo']}
  }));
  const server=spawn(process.execPath,['server/local.mjs'],{env:{
    HOST:'127.0.0.1',PORT:'0',DATA_DIR:dir,FLOWDESK_OWNER_PASSWORD:password,
    FLOWDESK_REVIEW_INTERVAL_MS:'1000',FLOWDESK_AGENT_CONNECTORS:JSON.stringify(apps)
  }});
  server.stderr.on('data',b=>errors.push(String(b)));
  let browser;
  try{
    const [banner]=await once(server.stdout,'data',{signal:AbortSignal.timeout(15000)});
    const base='http://'+String(banner).match(/127\.0\.0\.1:\d+/)[0];
    const auth='Basic '+Buffer.from('owner:'+password).toString('base64');
    const api=async(path,body)=>{
      const res=await fetch(base+path,{method:body?'POST':'GET',headers:{authorization:auth,'content-type':'application/json'},
        ...(body?{body:JSON.stringify(body)}:{})});
      const raw=await res.text();
      assert.equal(res.status,200,raw);
      return JSON.parse(raw);
    };
    const makeRow=(id,arms,title='分流与线索核对')=>{
      const sidDaily=[];
      for(const date of dates)for(const a of arms){
        sidDaily.push({date,sid:a.sid,placement:'卡片',impressions:1000,clicks:100,deep:10,
          spend:a.role==='control'?100:120,updatedAt:'2025-01-04T00:01:00+08:00'});
      }
      return {id,owner:'',title,cat:'广告体验',state:'实验中',priority:'P1 高',
        updated:dates[0],created:dates[0],logs:[],experimentArms:arms,
        sidStart:'2024-12-31',expStart:dates[0],expEnd:dates[2],placements:['卡片'],analysisMetric:'cost',sidDaily};
    };
    // Reverse BOTH array order and lexicographical SID order to catch index/SID guessing
    const outOfOrderArms=[
      {role:'treatment',name:'策略 B',sid:'a-treat-1',share:50,strategy:'实验'},
      {role:'control',name:'基线',sid:'z-ctrl-1',share:50,strategy:'对照'}
    ];
    const row1=makeRow(1,outOfOrderArms,'分组顺序验证');
    await api('/api/workspace',{revision:0,changes:[{c:'demands',k:'1',v:row1}]});
    for(const a of apps)await api('/api/agent/v1/connectors',{connector:a.id,enabled:true,generation:''});

    const submitLead=async(app,qId,qLabel,validFn,skillId='quality-check',genOffsetMs=0)=>{
      const writer=projectClient({...app,url:base}),ctx=await writer.context('1'),e=ctx.experiment;
      const sidByArm=new Map(row1.experimentArms.map(a=>[a.sid,a]));
      // Map canonical arm-N via role (control -> arm-1, treatment -> arm-2)
      const leadDays=dates.map(date=>({date,unlinked:0,duplicates:0,conflicts:0,
        groups:Object.fromEntries(e.arms.map(arm=>{
          const srcArm=row1.experimentArms.find(x=>x.role===arm.role);
          const {spend,deep}=row1.sidDaily.find(d=>d.date===date&&d.sid===srcArm.sid);
          return [arm.id,{spend,deep,valid:validFn(arm.role)}];
        }))}));
      assert.equal(sidByArm.size,2);
      await writer.analysis(ctx,{
        schemaVersion:1,demandId:'1',analysisId:crypto.randomUUID(),
        segment:e.segment,configVersion:e.configVersion,generatedAt:new Date(Date.now()+genOffsetMs).toISOString(),
        skill:{id:skillId,version:'1'},question:{id:qId,label:qLabel},
        scope:{...e.ordinary,placements:e.placements,armIds:e.arms.map(a=>a.id),aggregation:'group_sum'},
        provenance:{provider:app.leadSource.provider,jobRef:'sim-job',coverage:'complete',dataThrough:dates[2]},
        facts:[{key:'other',label:'模拟样本',unit:'个',values:{'arm-1':10,'arm-2':11}}],
        leadDays,qualityChecks:[{key:'dedup',label:'残余重复',unit:'条',status:'ok',value:0}],
        limitations:[],inferences:[],recommendations:[]
      });
    };
    // 8 matched questions (q-arms newest among them) + 1 top waiting question = 9 total (8 + 1 pages)
    for(let k=1;k<=7;k++){
      await submitLead(apps[0],'q-m-'+k,'线索核查项 '+k,r=>r==='treatment'?7:6,'quality-check',-10000+k*100);
      await submitLead(apps[1],'q-m-'+k,'线索核查项 '+k,r=>r==='treatment'?7:6,'quality-check',-9950+k*100);
    }
    await submitLead(apps[0],'q-arms','命名验证项',r=>r==='treatment'?7:6,'quality-check',-5000);
    await submitLead(apps[1],'q-arms','命名验证项',r=>r==='treatment'?7:6,'quality-check',-4950);
    await submitLead(apps[0],'q-wait','待补第二路项',r=>r==='treatment'?7:6,'quality-check',-2000);

    browser=await chromium.launch({headless:true,executablePath});
    const page=await browser.newPage({httpCredentials:{username:'owner',password,origin:base},
      locale:'zh-CN',timezoneId:'Asia/Shanghai',reducedMotion:'reduce',viewport:{width:1360,height:850}});
    page.setDefaultTimeout(15000);
    page.on('pageerror',e=>errors.push(e.message));
    const q=s=>page.locator(s),el=s=>q('[data-we-'+s+']');
    const seen=(l,re)=>l.filter({hasText:re}).first().waitFor();

    // P2.3 baseline check before editing shares
    await page.goto(base+'/?edition=v2#projects/1/experiments');
    await seen(q('.v-exp-context'),/计划 50%.*计划分流不代表实际入组/);

    // P1.2a: waiting state (leadResult === null) + 9-question pagination
    await q('[data-v2="open-explorer"]').click();
    await seen(el('chat-log'),/配对 3 天/);
    await el('leads').click();
    await seen(el('lead-panel'),/已读 8 \/ 共 9 题/);
    await seen(el('lead-panel'),/需要两份当前分段/);
    assert.equal(await el('quote-leads').count(),0);
    await el('lead-more').click();
    await seen(el('lead-panel'),/已读 9 \/ 共 9 题/);
    assert.equal(await el('lead-more').count(),0);
    assert.equal(await q('[data-we-lead-q="q-wait"]').getAttribute('aria-pressed'),'true');
    await q('[data-we-lead-q="q-m-1"]').click();
    await seen(el('lead-panel'),/两路有效线索核对 · 线索核查项 1/);

    // P1.2b: choose state (3 receipts, leadResult === null) + 503 recovery + <select> preservation
    await submitLead(apps[1],'q-wait','待补第二路项',r=>r==='treatment'?7:6,'quality-check',-1500);
    await submitLead(apps[2],'q-wait','待补第二路项',r=>r==='treatment'?6:6,'backup-skill',-1000);
    await el('leads').click();
    await seen(el('lead-panel'),/已读 8 \/ 共 9 题/);
    await el('pair').waitFor();
    const selects=el('lead-panel').locator('select');
    assert.equal(await selects.count(),2);
    const chosenVal=await selects.nth(1).locator('option').nth(2).getAttribute('value');
    await selects.nth(1).selectOption(chosenVal);
    assert.equal(await selects.nth(1).inputValue(),chosenVal);
    await page.route(u=>u.pathname==='/api/agent/v1/analysis-results'&&u.searchParams.get('view')==='lead-checks'&&u.searchParams.get('page')==='2',
      r=>r.fulfill({status:503,json:{error:'服务暂时繁忙'}}),{times:1});
    await el('lead-more').click();
    await seen(el('lead-panel'),/服务暂时繁忙.*可重试/);
    assert.equal(await el('lead-more').isDisabled(),false);
    assert.equal(await selects.nth(1).inputValue(),chosenVal,'503 retry must preserve user select choice');
    await el('lead-more').click();
    await seen(el('lead-panel'),/已读 9 \/ 共 9 题/);
    assert.equal(await selects.nth(1).inputValue(),chosenVal,'successful pagination must preserve user select choice');
    await q('[data-we-lead-q="q-m-1"]').click();
    await seen(el('lead-panel'),/两路有效线索核对 · 线索核查项 1/);

    // P2.4 & P2.5: verified arm names (out-of-order array & SID) + deduped lineage note
    await q('[data-we-lead-q="q-arms"]').click();
    await seen(el('lead-panel'),/两路有效线索核对 · 命名验证项/);
    const cardText=await q('.ws-lead-card').innerText();
    assert.match(cardText,/策略 B 对比 基线/);
    const lineageMsg='已登记 Agent 查询和固定代码两条路径，线索定义和归因规则一致。登记的上游未重合，实际独立性仍需核实。';
    assert.equal(cardText.split(lineageMsg).length-1,1,'lineage note must be deduplicated');

    // Perturb one lead-comparison response's plannedPercent so leadReportScope passes while verifiedArmMap rejects and falls back
    await page.route(u=>u.pathname==='/api/agent/v1/analysis-results'&&u.searchParams.get('view')==='lead-comparison',async route=>{
      const resp=await route.fetch();
      const body=await resp.json();
      body.arms=body.arms.map((a,i)=>i===0?{...a,plannedPercent:99}:a);
      await route.fulfill({response:resp,json:body});
    },{times:1});
    await q('[data-we-lead-q="q-arms"]').click();
    await seen(el('lead-panel'),/实验组 arm-2 对比 对照组 arm-1/);
    assert.doesNotMatch(await q('.ws-lead-card').innerText(),/策略 B|基线/);

    // Advance server demandVersion without reloading page -> client scope check blocks stale comparison
    const wsNow=await api('/api/workspace');
    await api('/api/workspace',{revision:wsNow.revision,changes:[{c:'demands',k:'1',v:{...row1,title:'分组顺序验证 v2'}}]});
    await q('[data-we-lead-q="q-arms"]').click();
    await seen(el('lead-panel'),/当前报告和两份线索回执无法按相同范围核对/);

    // P2.3: planned split 20/80, 0/100, null/50 with full page reloads
    const checkSplit=async(shares,re)=>{
      const ws=await api('/api/workspace');
      const arms=outOfOrderArms.map((a,i)=>({...a,share:shares[i]}));
      await api('/api/workspace',{revision:ws.revision,changes:[{c:'demands',k:'1',v:{...row1,experimentArms:arms}}]});
      await page.reload();
      await seen(q('.v-exp-context'),re);
    };
    await checkSplit([20,80],/计划 20%.*计划 80%.*不等分流（计划比例不代表实际入组）/);
    await checkSplit([0,100],/计划 0%.*计划 100%.*不等分流（计划比例不代表实际入组）/);
    await checkSplit([null,50],/计划未填.*计划 50%.*计划分流未知（不代表实际入组）/);

    assert.deepEqual(errors,[],'lead/arms regression must have zero page/server errors');
    console.log('PASS P1.2 (waiting/choose 9-item pagination + 503 select preservation), P2.3 (splits), P2.4 (arm names & stale fallback), P2.5 (lineage dedup)');
    return {waitingPaginated:9,choose503PreservedSelect:true,splitsVerified:true,armNamesVerified:true,lineageDeduped:true};
  }finally{
    await browser?.close();
    if(server.exitCode===null&&server.signalCode===null){
      const stopped=once(server,'exit');server.kill();await stopped;
    }
    rmSync(dir,{recursive:true,force:true});
  }
}

module.exports=main;
if(require.main===module)main().catch(err=>{console.error(err);process.exitCode=1;});

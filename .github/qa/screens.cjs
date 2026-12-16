// CI-only, isolated Chromium. The compiled Worker serves every request in memory.
// There is no HTTP listener, login session, deployment DB or internet data source.
const {chromium}=require('playwright-core');
const {resolve,join}=require('node:path');
const {existsSync,mkdirSync,writeFileSync}=require('node:fs');
const {pathToFileURL}=require('node:url');
const assert=require('node:assert/strict');
const root=resolve(__dirname,'../..'),out=resolve(process.argv[2]||'outputs/qa/ui');
const site='https://flowdesk.invalid';
const widths=[[1440,900],[1280,720],[768,1024],[390,844]];
const pages=[
  ['home','首页','home-space'],['pool','需求空间','request-pool'],['experiment','实验数据','experiments'],
  ['reports','工作报告','work-reports'],['assistant','工作助理','assistant-space'],['monitor','经营监控','revenue-monitor'],
  ['board','数据看板','dataset-space'],['tools','常用工具箱','toolbox'],['data','数据管理','data-admin-space'],['settings','设置','company-space']
];
const result={schemaVersion:1,ok:false,screens:[],errors:[],requests:[],interactions:[]};
mkdirSync(out,{recursive:true});
const write=()=>writeFileSync(join(out,'screens.json'),JSON.stringify(result,null,2));
async function run(){
  const {default:worker}=await import(pathToFileURL(join(root,'dist/server/index.js')));
  const {openDatabase}=await import(pathToFileURL(join(root,'server/sqlite.mjs')));
  const executablePath=[process.env.CHROME_BIN,'/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'].find(p=>p&&existsSync(p));
  const browser=await chromium.launch({executablePath,headless:true});
  result.browser=browser.version();
  try{
    for(const [width,height] of widths){
      const db=openDatabase(':memory:');
      const env={DB:db,FLOWDESK_OWNER_SUBJECT:'qa-owner'};
      const context=await browser.newContext({locale:'zh-CN',timezoneId:'Asia/Shanghai',serviceWorkers:'block',
        viewport:{width,height},reducedMotion:'reduce'});
      context.setDefaultTimeout(10000);
      const page=await context.newPage();
      let current='startup';
      const issue=message=>result.errors.push({width,current,message:String(message).slice(0,360)});
      page.on('pageerror',e=>issue(e.message));
      page.on('popup',()=>issue('Unexpected new tab'));
      await context.route('**/*',async route=>{
        const req=route.request(),url=new URL(req.url());
        if(url.origin!==site||!['HEAD','GET'].includes(req.method())){
          issue('Blocked non-fixture request '+req.method()+' '+url.pathname);return route.abort();
        }
        try{
          const response=await worker.fetch(new Request(url,{method:req.method(),headers:{'oai-authenticated-user-id':'qa-owner'}}),env);
          const body=Buffer.from(await response.arrayBuffer());
          result.requests.push({width,path:url.pathname,code:response.status,bytes:body.length});
          if(!response.ok)issue('HTTP '+response.status+' '+url.pathname);
          await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body});
        }catch(e){if(!page.isClosed()){issue(e.message);await route.abort().catch(()=>{});}}
      });
      const q=selector=>page.locator(selector);
      const click=async selector=>{
        const button=q(selector);
        await button.first().waitFor();
        assert.equal(await button.count(),1,selector);
        await button.click();
        result.interactions.push({width,current,selector});
      };
      const settle=async()=>{
        await page.evaluate(async()=>{
          await document.fonts.ready;
          for(let i=0;i<2;i++)await new Promise(r=>requestAnimationFrame(r));
        });
      };
      async function capture(name,selector){
        current=name;
        await q(selector).waitFor();
        await page.waitForFunction(sel=>document.querySelector(sel)?.innerText.trim().length>=4,selector);
        await q('.board-loading:visible').first().waitFor({state:'hidden'});
        await settle();
        const info=await q(selector).evaluate(el=>{
          const items=[...el.querySelectorAll('button,input:not([type=hidden]),select,textarea,a[href],[role=button],summary')].filter(a=>a.checkVisibility({visibilityProperty:true,opacityProperty:true})&&a.getBoundingClientRect().width>0);
          const hasName=a=>a.innerText?.trim()||a.getAttribute('aria-label')||a.getAttribute('aria-labelledby')||a.labels?.length||a.title||a.placeholder;
          const label=a=>(a.id||a.getAttribute('aria-label')||a.innerText||a.className||a.tagName).toString().trim().slice(0,42);
          const clipped=items.filter(a=>a.scrollWidth>a.clientWidth+3&&getComputedStyle(a).overflowX==='hidden'&&getComputedStyle(a).textOverflow!=='ellipsis');
          return {pageOverflow:Math.max(0,document.documentElement.scrollWidth-innerWidth),
            rendered:items.length,unnamed:items.filter(a=>!hasName(a)).map(label),
            clipped:clipped.map(label),small:items.filter(a=>{const r=a.getBoundingClientRect();return Math.min(r.width,r.height)<23.5;}).map(label),
            modal:!!el.closest('dialog[open]'),focusInside:el.contains(document.activeElement),
            panel:el.getBoundingClientRect().toJSON(),text:el.innerText.trim().slice(0,65)};
        });
        const file=width+'-'+name+'.png';
        await page.screenshot({path:join(out,file),animations:'disabled',caret:'hide'});
        if(info.unnamed.length)issue('Unnamed controls '+info.unnamed.join(','));
        if(info.pageOverflow>2)issue('Document wider than viewport by '+info.pageOverflow+'px');
        if(info.modal&&(!info.focusInside||info.panel.x< -1||info.panel.right>width+1||info.panel.bottom>height+1))issue('Dialog focus or bounds');
        result.screens.push({width,height,name,file,...info});
      }
      async function checkStageColors(selector,minimum){
        const problems=await page.evaluate(({selector,minimum})=>{
          const errors=[],root=document.documentElement,original=root.dataset.skin;
          const palette=el=>{
            const {color,backgroundColor}=getComputedStyle(el);
            return [color,backgroundColor].join('/');
          };
          const stages=[...document.querySelectorAll('#metrics .stage-card')];
          const targets=[...document.querySelectorAll(selector)];
          if(stages.length!==7||targets.length<minimum)errors.push('Missing labels '+selector);
          try{
            for(const skin of ['classic','bay','iris','amber']){
              if(skin==='classic')delete root.dataset.skin;
              else root.dataset.skin=skin;
              const byState=new Map();
              for(const stage of stages){
                const state=stage.dataset.metric,label=stage.querySelector('.status');
                if(!label||label.textContent.trim()!==state){errors.push('Missing stage '+state);continue;}
                byState.set(state,palette(label));
                const dot=label.querySelector('i');
                if(!dot||getComputedStyle(dot).backgroundColor!==getComputedStyle(label).color)
                  errors.push(skin+' dot '+state);
                if(stage.matches('[aria-pressed=true]')&&palette(stage)!==palette(label))
                  errors.push(skin+' selected '+state);
              }
              for(const target of targets){
                const state=target.dataset.filterValue||target.textContent.trim();
                if(byState.get(state)!==palette(target))errors.push(skin+' '+selector+' '+state);
              }
            }
          }finally{
            if(original===undefined)delete root.dataset.skin;
            else root.dataset.skin=original;
          }
          return errors;
        },{selector,minimum});
        assert.deepEqual(problems,[]);
      }
      async function dismiss(selector='#detail'){
        await page.keyboard.press('Escape');
        await q(selector).waitFor({state:'hidden'});
      }
      async function verifyXlsx(selector){
        const [download]=await Promise.all([page.waitForEvent('download'),click(selector)]);
        assert.match(download.suggestedFilename(),/\.xlsx$/);
        const stream=await download.createReadStream(),parts=[];
        for await(const part of stream)parts.push(part);
        const bytes=Buffer.concat(parts);
        assert.equal(bytes.readUInt32LE(0),0x04034b50);
        assert.ok(bytes.includes('xl/worksheets/sheet2.xml'));
        await download.delete();
      }
      async function navigate(key,label,id){
        current=key;
        if(key!=='home'){
          if(await q('#menu').isVisible()&&await q('#menu').getAttribute('aria-expanded')!=='true')await click('#menu');
          await click('#mainnav [data-nav="'+label+'"]');
        }
        await q('[data-nav="'+label+'"][aria-current=page]').waitFor({state:'attached'});
        if(key==='data')await q('[data-health-summary] tbody tr').first().waitFor();
        if(key==='board')await q('#dataset-space button:visible').first().waitFor();
        await capture(key,'#'+id);
      }
      try{
        await page.goto(site+'/?demo=hive');
        for(const args of pages){
          await navigate(...args);
          if(args[0]==='reports'&&width<=768){
            assert.equal(await q('.reader-nav').isVisible(),false);
            assert.equal(await q('#work-reports .report-jump select').isVisible(),true);
          }
          if(args[0]==='pool'){
            await checkStageColors('#results .state-select .status',1);
            const toggle='#metrics [data-toggle-demand-stages]';
            const expand=await q(toggle).isVisible();
            if(expand)await click(toggle);
            const stage='#metrics [data-metric="开发中"]';
            await click(stage+' .status');
            assert.equal(await q(stage).getAttribute('aria-pressed'),'true');
            await checkStageColors('#active-filters [data-remove-filter=status]',1);
            await click('#active-filters [data-remove-filter=status]');
            assert.equal(await q(stage).getAttribute('aria-pressed'),'false');
            if(expand)await click(toggle);
            await click('#statusfilter');
            await capture('filters','#statusfilter-options');
            await checkStageColors('#statusfilter-options .status',7);
            await click('#statusfilter-options [value="实验中"]');
            await click('#statusfilter-options [value="已结束"]');
            await dismiss('#statusfilter-options');
            await click('[data-layout=board]');
            // Full reload verifies that both filter values and the view survive.
            await page.reload();
            await q('#statusfilter').waitFor();
            assert.equal(await q('#statusfilter-options input:checked').count(),2);
            await checkStageColors('#active-filters [data-remove-filter=status]',2);
            assert.equal(await q('[data-layout=board]').evaluate(el=>el.classList.contains('active')||el.getAttribute('aria-pressed')==='true'),true);
            await click('#statusfilter');
            await click('#statusfilter-options [data-pick-clear]');
            assert.equal(await q('#statusfilter-options input:checked').count(),0);
            await dismiss('#statusfilter-options');
            await click('[data-layout=list]');
            await click('#create');
            await capture('create','#detail[open]');
            await dismiss();
            await click('#results [data-pool-select="1002"]');
            await click('#results [data-pool-select="1003"]');
            await click('#results [data-pool-batch-edit]');
            await capture('batch','#detail[open]');
            assert.equal(await q('[data-batch-preview] li').count(),2);
            await dismiss();
            await click('#results tr[data-id="1002"] .title-value');
            await capture('demand','#detail[open]');
            await dismiss();
            for(const layout of ['board','gantt','list']){
              current=layout==='board'?'kanban':layout;
              await click('[data-layout='+layout+']');
              if(layout==='board'){
                await checkStageColors('#results .column h3 .status',7);
                const cards=q('#results .boardcard .board-exp-data');
                await cards.first().waitFor();
                assert.match(await q('.boardcard[data-id="1007"] .experiment-direction:visible').first().innerText(),/\+3\.01%/);
                await settle();
                const overflow=await cards.evaluateAll(cards=>cards.flatMap(card=>{
                  const bounds=card.getBoundingClientRect();
                  return [card,...card.querySelectorAll('.compact-experiment-result,.experiment-direction,.compact-changes,.compact-changes>span')]
                    .filter(el=>el.getClientRects().length&&el.clientWidth&&
                      (el.scrollWidth>el.clientWidth+2||el.getBoundingClientRect().right>bounds.right+2))
                    .map(el=>[card.closest('.boardcard').dataset.id,el.className,el.scrollWidth,el.clientWidth]);
                }));
                if(overflow.length)issue('Truncated metrics '+JSON.stringify(overflow));
              }
              if(layout==='gantt')await checkStageColors('#results .glegend-source',7);
              if(layout==='gantt'&&width===768){
                const fixed=await q('.gscroll .gperson-head').last().evaluate(el=>el.getBoundingClientRect().right-el.closest('.gscroll').getBoundingClientRect().left);
                assert.ok(fixed>0&&fixed<245,'Gantt people columns consume the date area');
              }
              if(layout!=='list')await capture(layout==='board'?'kanban':layout,'#request-pool');
            }
            await click('#demand-sections [href="#demands/feedback"]');
            await capture('feedback','#feedback-space');
            await click('#feedback-space [data-feedback-new]');
            await capture('new-feedback','#detail[open]');
            await dismiss();
          }
          if(args[0]==='experiment'){
            const exp='#exp-content ';
            await q(exp+'.experiment-config summary').first().waitFor({state:'attached'});
            assert.match(await q(exp+'.experiment-config summary').first().textContent(),/周边推荐卡/);
            const search=q('[data-directory-query]'),segment=q('[data-origin="experiment"][data-segment-row="1001"]');
            assert.equal(await q(exp+'[data-analysis-method=did]').getAttribute('aria-pressed'),'true');
            assert.equal(await q(exp+'[data-report-source=external]').getAttribute('aria-pressed'),'true');
            await search.fill('B1');
            assert.equal(await q('[data-exp-select="1001"]').getAttribute('data-match-segment'),'1');
            await search.press('Enter');assert.equal(await segment.inputValue(),'1');
            await search.fill('推荐卡');await search.press('Enter');assert.equal(await segment.inputValue(),'2');
            await search.fill('no such experiment 123');
            assert.match(await q('[data-directory-results]').textContent(),/没有匹配项/);
            await search.press('Escape');assert.equal(await search.inputValue(),'');
            await click(exp+'[data-analysis-method=ordinary]');
            await capture('ordinary',exp+'.exp-detail');
            await click(exp+'[data-report-source=external]');
            await click(exp+'[data-analysis-method=did]');
            await q(exp+'[data-analysis-method=did][aria-pressed=true]').waitFor();
            assert.equal(await q('#detail[open]').count(),0);
            await capture('did','#exp-content');
            await click(exp+'[data-report-source=workspace]');
            await q(exp+'[data-report-source=workspace][aria-pressed=true]').waitFor();
            assert.equal(await q('#detail[open]').count(),0);
            await click(exp+'[data-analysis-method=ordinary]');
            await click(exp+'.rd-open');
            const modal='.rd-modal[open] ',days=q(modal+'.rd-grid button:enabled');
            if(await days.count()<3&&await q(modal+'[data-step="-1"]').isEnabled())await click(modal+'[data-step="-1"]');
            const day=days.first(),date=await day.getAttribute('data-rd-date');
            await day.click();
            await click(modal+'[data-rd-apply]');
            await q(exp+'.rd-open em').waitFor();
            await page.reload();await q(exp+'.rd-open em').waitFor();
            assert.equal(await q(exp+'[data-report-source=workspace]').getAttribute('aria-pressed'),'true');
            assert.equal(await q(exp+'[data-analysis-method=ordinary]').getAttribute('aria-pressed'),'true');
            await click(exp+'[data-report-source=external]');
            const selected=exp+'.placement-report-stack:not([hidden]) [data-report-focus]';
            await q(selected).selectOption({index:2});
            assert.match(await q(exp+'.placement-report-stack:not([hidden]) .experiment-focus').innerText(),/^策略 C/);
            await click(exp+'[data-report-review]');
            await capture('diagnostics','dialog.rd-diagnostics[open]');
            assert.match(await q('.rd-diagnostics').innerText(),/策略 C/);
            await dismiss('dialog.rd-diagnostics');
            await click(exp+'[data-report-impact]');
            assert.equal(await q('.rd-impact article').count(),1);
            await capture('impact','dialog.rd-impact[open]');
            assert.ok((await q('dialog.rd-impact').innerText()).includes(date));
            await dismiss('dialog.rd-impact');
            await verifyXlsx(exp+'[data-report-xlsx]');
            await click(exp+'[data-intent=cite]');
            const form='#detail[open] #report-reference-form ';
            await click(form+'input[name=week]');
            await capture('citation','#detail[open]');
            const reading=await q(form+'[data-ref-lines]').innerText();
            assert.match(reading,/手动排除，未补充原因/);
            assert.match(reading,/策略 C.*计划估算/);
            assert.doesNotMatch(reading,/策略 B/);
            await click(form+'[type=submit]');
            await q(exp+'[data-reference-week]').waitFor();
            await click(exp+'[data-edit-reference][data-intent=follow]');
            const action='复核完整日覆盖范围';
            await q(form+'[name=action]').fill(action);
            await q(form+'[name=owner]').selectOption({index:1});
            await click(form+'[type=submit]');
            await q('#report-reference-form').waitFor({state:'hidden'});
            await click(exp+'[data-reference-meeting]');
            const quote=q('#detail[open] .standup-body .brief-reference').first();
            await quote.waitFor();
            assert.ok((await quote.innerText()).includes(date));
            assert.ok((await quote.innerText()).includes(action));
            await dismiss();
            await click(exp+'[data-reference-week]');
            const weekly=q('#work-reports .brief-reference').first();
            await weekly.waitFor();
            assert.ok((await weekly.innerText()).includes(date));
            assert.ok((await weekly.innerText()).includes(action));
            await weekly.locator('[data-open-reference]').click();
            await q(exp+'reference-comparison').waitFor();
            assert.match(await q(exp+'.rd-open').innerText(),/已排除/);
            await click(exp+'.rd-reset');
            if(await q('#menu').isVisible()&&await q('#menu').getAttribute('aria-expanded')!=='true')await click('#menu');
            await click('#mainnav [data-nav="首页"]');
            await click('#home-projects');
            await capture('projects','#detail[open]');
            const projects='#detail .pp-list ';
            await q(projects+'select').selectOption('actions');
            await q(projects+'input').fill(action);
            assert.equal(await q(projects+'.pp-name').count(),1);
            await click(projects+'.pp-name[data-id="1001"]');
            const record='#detail .pp-evidence';
            await click(record+'>summary');
            await q(record+' .brief-reference').scrollIntoViewIfNeeded();
            await capture('evidence','#detail[open]');
            const facts=await q(record).innerText();
            assert.ok(facts.includes(action)&&facts.includes(date));
            assert.match(facts,/策略 C.*计划估算/);
            await click('#detail [data-project-return]');
            assert.equal(await q(projects+'input').inputValue(),action);
            assert.equal(await q(projects+'select').inputValue(),'actions');
            await dismiss();
          }
          if(args[0]==='board'){
            await verifyXlsx('#dataset-space [data-board-xlsx]');
            await click('#board-filter-date');
            await click('#board-custom-range');
            await capture('dates','dialog.board-date-dialog[open]');
            await dismiss('dialog.board-date-dialog');
            await click('[data-board-run]');
          }
          if(args[0]==='data'){
            const health=q('[data-health-summary] table');
            await health.waitFor();
            if(width<=768)assert.equal(await health.evaluate(el=>el.scrollWidth<=el.closest('[data-health-summary]').clientWidth+2),true);
            for(const [part,sel] of [['datasets','#hive-manager'],['schedules','schedule-task-list']]){
              await click('.data-admin-tabs [href="#data/'+part+'"]');
              await q(sel).waitFor();
              if(part==='schedules'){
                await q('schedule-task-list[data-demo] .run-table tbody tr').first().waitFor();
                assert.match(await q('schedule-task-list [data-runs-notice]').textContent(),/模拟任务 · 只读预览.*共 [1-9]\d* 条/);
                assert.equal(await q('schedule-task-list [data-run-refresh]').count(),0);
              }
              await capture(part,'#data-admin-space');
            }
          }
          if(args[0]==='settings'){
            await click('[data-settings-section=access]');
            await q('#team-admin button').first().waitFor();
            await capture('access','#company-space');
            await click('[data-settings-section=appearance]');
            for(const skin of ['bay','iris','amber']){
              await click('#settings-appearance [data-choose-skin='+skin+']');
              assert.equal(await q('html').getAttribute('data-skin'),skin);
              await capture(skin,'#company-space');
            }
          }
          if(args[0]==='reports'){
            await click('[data-report-mode=week]');
            await q('[data-report-mode=week][aria-pressed=true]').waitFor();
            await capture('weekly','#work-reports');
            await click('[data-report-library=history]');
            await capture('history','#work-reports');
          }
        }
        current='did-reopen';
        await require('./did-reopen.cjs')({page,db,env,site,capture});
      }catch(e){
        issue(e.stack||e);
        await page.screenshot({path:join(out,width+'-failure.png')}).catch(()=>{});
      }finally{
        console.log(width,current,result.screens.filter(s=>s.width===width).length,result.errors.filter(s=>s.width===width).slice(0,5));
        await context.close();db.close();write();
      }
    }
  }finally{await browser.close();}
  const required=[...pages.map(([key])=>key),'filters','create','batch','demand','kanban','gantt','feedback','new-feedback',
    'ordinary','did','did-reopen','impact','diagnostics','citation','projects','evidence','weekly','history','dates','datasets','schedules','access','bay','iris','amber'].sort();
  for(const [width] of widths)assert.deepEqual(result.screens.filter(s=>s.width===width).map(s=>s.name).sort(),required,
    'missing or duplicate QA capture at '+width+' px');
  assert.equal(result.errors.length,0,'see screens.json');
  result.ok=true;
}
run().catch(e=>{console.error(e);process.exitCode=1;}).finally(write);

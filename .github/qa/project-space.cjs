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
    const today=q('[data-vt-row="1001"]'),day=q('[data-vt-act=day]');
    const group=name=>q('[data-vt-act="tab-'+name+'"]'),backToProjects=()=>q('.v-crumb a[href="#projects"]').click();
    const issue=key=>today.locator('a[href$="/q-'+key+'"]:visible');
    const selected=key=>q('[data-vb-question="'+key+'"][aria-pressed=true]');
    const search=q('.v-list [aria-label="搜索项目"]');
    async function captureHome(name){
      await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
      await page.waitForFunction(()=>document.getAnimations().every(a=>a.playState!=='running'||a.effect.getTiming().iterations===Infinity));
      await page.waitForFunction(()=>![...document.querySelectorAll('.v-record[aria-busy=true]')].some(el=>{
        const rect=el.getBoundingClientRect();
        return rect.top<innerHeight&&rect.bottom>0;
      }));
      const fit=await page.evaluate(()=>({
        width:innerWidth,content:document.documentElement.scrollWidth,rail:document.querySelector('#sidebar').getBoundingClientRect().right,
        fitsBar:[...document.querySelectorAll('.work>.top>*')].every(el=>{
          const b=el.getBoundingClientRect(),bar=el.parentElement.getBoundingClientRect();
          return !b.width||b.top>=bar.top-1&&b.bottom<=bar.bottom+1;
        })
      }));
      assert.equal(fit.width,page.viewportSize().width);
      assert.ok(fit.content<=fit.width,'page overflow in '+name);
      assert.ok(fit.fitsBar,'top bar overflow in '+name);
      if(fit.width<=390)assert.ok(fit.rail<=1,'navigation covers '+name);
      await shot(name);
    }
    await today.getByText(/无法关联/).waitFor();
    assert.equal(await today.count(),1);
    assert.match(await today.innerText(),/无法关联\s*3\s*条/);
    assert.match(await today.innerText(),/点击变化.*待产出/);
    assert.equal(await today.locator('details[open]').count(),0);
    await captureHome('projects');
    // The shortcut is a real link, independent from the disclosure. Returning
    // from the same destination should not open a previously collapsed row.
    assert.equal(await issue('clicks').count(),1);
    assert.match(await issue('clicks').innerText(),/点击变化.*待产出/);
    assert.equal(await today.locator('summary a,summary button').count(),0);
    await issue('clicks').press('Enter');
    await selected('clicks').waitFor();
    // Escape on an analysis page must not run a draft board's cancellation handler.
    await page.keyboard.press('Escape');
    assert.equal(await selected('clicks').isVisible(),true);
    assert.deepEqual(errors,[]);
    await page.goBack();
    await issue('clicks').and(q(':focus')).waitFor();
    assert.equal(await today.locator('details[open]').count(),0);
    assert.equal(await group('all').getAttribute('aria-pressed'),'true');
    // Keyboard expansion still leads to the full secondary action.
    await today.locator('summary').press('Enter');
    await page.keyboard.press('Tab');
    await issue('clicks').and(q(':focus')).waitFor();
    assert.match(await today.innerText(),/上次.*未代入/);
    await captureHome('today-expanded');
    await page.keyboard.press('Enter');
    await selected('clicks').waitFor();
    await page.goBack();
    await issue('clicks').and(q(':focus')).waitFor();
    assert.equal(await today.locator('details[open]').count(),1);
    await today.locator('summary').press('Space');
    await page.keyboard.press('Shift+Tab');
    await today.locator('.vt-quick:focus').waitFor();
    assert.equal(await today.locator('details[open]').count(),0);
    await group('wait').click();
    await today.getByText('看覆盖').click();
    await selected('clicks').waitFor();
    assert.match(await selected('clicks').innerText(),/待产出/);
    assert.match(await q('.vb-reference').innerText(),/上次同口径结果.*未代入本次/);
    await shot('today-clicks');
    await backToProjects();
    await issue('clicks').and(q(':focus')).waitFor();
    assert.equal(await group('wait').getAttribute('aria-pressed'),'true');
    // The native toggle event is queued. Navigating in the same turn must
    // use the actual disclosure state, including when the issues swap roles.
    for(const open of [false,true]){
      await today.evaluate((row,open)=>{
        row.querySelector('details').open=open;
        row.querySelector((open?'.vt-sub':'.vt-quick')+'[href$="/q-quality"]').click();
      },open);
      await selected('quality').waitFor();
      await page.goBack();
      await issue('quality').and(q(':focus')).waitFor();
      assert.equal(await today.locator('details').evaluate(el=>el.open),open);
    }
    await group('review').click();
    await issue('quality').click();
    await selected('quality').waitFor();
    await backToProjects();
    await issue('quality').and(q(':focus')).waitFor();
    assert.equal(await group('review').getAttribute('aria-pressed'),'true');
    // A different project is the only directory hit. It must not join the preview.
    await search.fill('信息流广告频控优化');
    assert.equal(await q('.v-table-row').count(),1);
    assert.match(await q('.v-table-row').innerText(),/信息流广告频控优化/);
    assert.match(await day.innerText(),/带入日会\s*·\s*1$/);
    assert.match(await q('#vt-day-scope').innerText(),/推荐卡排序/);
    assert.doesNotMatch(await q('#vt-day-scope').innerText(),/信息流广告频控优化/);
    await day.click();
    await q('[data-vb-summary]').getByText(/已选 1 项/).waitFor();
    assert.deepEqual(await q('[data-vb-id]:checked').evaluateAll(nodes=>nodes.map(el=>el.dataset.vbId)),['1001']);
    await q('[data-vb=copy]').click();
    await q('.vb-review').waitFor();
    assert.match(await q('.vb-review').innerText(),/推荐卡排序/);
    assert.doesNotMatch(await q('.vb-review').innerText(),/信息流广告频控优化/);
    await shot('today-to-day');
    await backToProjects();
    await day.and(q(':focus')).waitFor();
    assert.equal(await search.inputValue(),'信息流广告频控优化');
    await search.fill('搜索空态示例');
    await q('.v-empty').getByRole('button',{name:'清空搜索'}).click();
    assert.equal(await search.inputValue(),'');
    assert.ok(await search.evaluate(el=>el===document.activeElement));
    assert.equal(await group('review').getAttribute('aria-pressed'),'true');
    await page.setViewportSize({width:390,height:844});
    await captureHome('today-phone');
    await group('all').click();
    if(await today.locator('details[open]').count())await today.locator('summary').click();
    await page.setViewportSize({width:320,height:760});
    await page.keyboard.press('Home');
    await captureHome('today-narrow');
    const actions=q('[data-vt-row] .vt-primary');
    assert.equal(await actions.count(),4);
    assert.ok(await actions.evaluateAll(els=>els.every(el=>{
      const rect=el.getBoundingClientRect();
      return rect.top>=0&&rect.bottom<=innerHeight&&rect.width>0&&rect.height>0;
    })));
    // Dates and next steps must both be readable on a phone. A recent
    // project may have been inserted above the directory on return.
    const dueText=q('.v-table-row:has(.v-name[href="#projects/1004"]) .v-next span');
    assert.ok(await dueText.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await group('review').click();
    const directoryTitle=q('.v-list .v-name[href="#projects/1005"]');
    const directoryRecord=q('[data-v-record="1001"] .v-record-link');
    for(const source of [directoryTitle,directoryRecord]){
      const target=source===directoryTitle?source:q('[data-v-record="1001"]');
      // The workbench can change height after the first row is visible.
      // Compare settled positions with the position at activation.
      await q('[data-vt][aria-busy=false]').waitFor();
      await target.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
      await source.waitFor();
      const previous=await source.getAttribute('href');
      await source.evaluate(el=>el.addEventListener('click',()=>{
        window.qaDirectoryTop=el.getBoundingClientRect().top;
      },{once:true}));
      await source.press('Enter');
      await q('.v-crumb a[href="#projects"]').waitFor();
      const top=await page.evaluate(()=>{const y=window.qaDirectoryTop;delete window.qaDirectoryTop;return y;});
      assert.ok(Number.isFinite(top));
      if(source===directoryTitle)await backToProjects();else await page.goBack();
      await source.and(q(':focus')).waitFor();
      await today.waitFor();
      await q('[data-vt][aria-busy=false]').waitFor();
      const recordId=source===directoryTitle?'1005':'1001';
      await q('.v-record[data-v-record="'+recordId+'"][aria-busy="false"]').waitFor();
      await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
      assert.equal(await source.getAttribute('href'),previous);
      assert.equal(await group('review').getAttribute('aria-pressed'),'true');
      const returned=await source.evaluate(el=>{
        const box=el.getBoundingClientRect();
        return {top:box.top,visible:box.top>40&&box.bottom<=innerHeight,focus:document.activeElement===el};
      });
      assert.ok(returned.focus&&returned.visible&&Math.abs(returned.top-top)<4,
        'directory '+recordId+' at '+top+' returned to '+JSON.stringify(returned));
    }
    await captureHome('directory-return');
    console.log('PASS collapsed shortcut, single-project scope, readable next steps and phone directory returns');
    // Neither recent project is in the filtered directory. Both returns
    // should target the matching card in the rail, even after reordering.
    await search.fill('AD-1004');
    const missedRecent=[];
    for(const [dialog,id] of [[false,1005],[true,1001]]){
      if(dialog)await q('[data-v2=recent]').click();
      const card='.v-recent[href^="#projects/'+id+'/"]';
      const source=q((dialog?'.v-recent-dialog ':'.v-recent-grid ')+card);
      const href=await source.getAttribute('href');
      await source.press('Enter');await q('.v-crumb').waitFor();
      assert.equal(await page.evaluate(()=>location.hash),href);
      if(dialog)await backToProjects();else await page.goBack();
      await q('[data-vt][aria-busy=false]').waitFor();
      await captureHome(dialog?'recent-dialog-return':'recent-rail-return');
      assert.equal(await search.inputValue(),'AD-1004');
      if(!await q('.v-recent-grid '+card).evaluate(el=>{
        const b=el.getBoundingClientRect();
        return document.activeElement===el&&el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2));
      }))missedRecent.push(id);
    }
    assert.deepEqual(missedRecent,[],'recent cards must regain visible focus');
    // A text match alone also succeeds for clipped, inaccessible suffixes.
    const longName='跨周投放实验阶段复盘'.repeat(6)+'甲线';
    const originalName=await page.evaluate(name=>{
      const row=rows.find(r=>r.id===1004),old=row.title;row.title=name;return old;
    },longName);
    await search.fill('甲线');
    const toggle=q('[data-v-results] .v-title-toggle:visible');
    if(await toggle.isVisible())await toggle.press('Space');
    const label=q('.v-name[href="#projects/1004"] strong');
    await label.scrollIntoViewIfNeeded();
    assert.ok(await label.evaluate((el,name)=>el.textContent===name&&el.scrollHeight<=el.clientHeight+1&&
      el.scrollWidth<=el.clientWidth+1,longName),'full project name must be readable on a narrow screen');
    await page.evaluate(name=>{rows.find(r=>r.id===1004).title=name;},originalName);
    await search.fill('');
    // Separate browser storage keeps this fixture out of the main visit history.
    const phone=await browser.newPage({httpCredentials:{username:'owner',password},viewport:{width:320,height:760}});
    try{
      phone.on('pageerror',e=>errors.push(e.message));
      await phone.route('**/*',r=>new URL(r.request().url()).origin===url&&r.request().method()==='GET'?r.continue():r.abort());
      await phone.goto(url+projects);
      await phone.locator('[data-vt][aria-busy=false]').waitFor();
      await phone.evaluate(name=>{
        rows.find(r=>r.id===1003).title=name;
        for(const id of [1005,1004,1003])ProjectSpace.recent(rows.find(r=>r.id===id),'overview');
        ProjectSpace.render();
      },longName);
      const rail=phone.locator('.v-recent-grid'),first=rail.locator('[data-v-recent-id="1003"]');
      const normal=await rail.evaluate(el=>el.clientHeight);
      const move=end=>rail.evaluate(async(el,end)=>{
        el.scrollTo({left:end?el.scrollWidth:0,behavior:'instant'});
        await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
        await Promise.all(el.getAnimations({subtree:true}).map(a=>a.finished.catch(()=>{})));
        return el.clientHeight;
      },end);
      await first.locator('.v-title-toggle').click();
      const short=await move(true);
      assert.ok(await first.evaluate(el=>el.getBoundingClientRect().right<=el.parentElement.getBoundingClientRect().left));
      await move(false);
      assert.ok(await first.evaluate((el,name)=>{
        const title=el.querySelector('strong'),text=title.getBoundingClientRect(),box=el.parentElement.getBoundingClientRect();
        return el.querySelector('[aria-expanded=true]')&&title.textContent===name&&title.scrollHeight<=title.clientHeight+1&&
          title.scrollWidth<=title.clientWidth+1&&text.left>=box.left&&text.right<=box.right&&text.bottom<=box.bottom;
      },longName),'returning to the first card keeps its full title expanded');
      assert.ok(short<=normal+2,'offscreen title enlarged the recent rail from '+normal+' to '+short+'px');
    }finally{await phone.close();}
    await group('all').click();
    for(const width of [768,1024,1100]){
      await page.setViewportSize({width,height:840});
      await page.evaluate(()=>window.scrollTo(0,0));
      await captureHome('today-'+width);
      assert.ok(await dueText.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    }
    await page.setViewportSize({width:1360,height:840});
    console.log('PASS today groups by project, follows both issues, restores focus and filters, limits the unsent draft and fits 1360/390/320px');
    await q('[data-v-scope="已结束"]').click();await today.waitFor();
    await q('[data-v-scope="进行中"]').click();
    await q('.v-list [aria-label="搜索项目"]').fill('推荐卡排序');
    await today.getByText(/无法关联/).waitFor();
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
    assert.match(await analysis.inputValue(),/策略 C 对比 基线.*实验日均 463/);
    await analysis.fill('原草稿保留');
    await section('experiments');await q('[data-v2=analysis]').click();
    assert.equal(await analysis.inputValue(),'原草稿保留');
    page.once('dialog',d=>d.accept());await q('[data-vw=discard]').click();
    await q('.vw-article').waitFor();
    // A project analysis is independent of standup/week drafts and of other unfinished notes.
    await section('experiments');
    const button=name=>page.getByRole('button',{name,exact:true});
    const openReport=()=>button('查看完整报告').click();
    const back=()=>page.getByRole('link',{name:'返回项目',exact:true}).click();
    const pair=page.getByRole('combobox',{name:'比较分组',exact:true});
    const strategy='策略 C 相对 基线';
    await q('.v-data .v-comparison').first().waitFor();
    assert.match(await q('.v-data').innerText(),/策略 B [\s\S]*CPA\s*-0.02%[\s\S]*策略 C [\s\S]*CPA\s*\+0.21%/);
    await openReport();
    await pair.selectOption({label:strategy});
    await q('.placement-report-stack [data-v-coverage]').filter({hasText:'干预后 1/2 天'}).waitFor();
    await shot('report-c');
    await back();await openReport();
    assert.equal(await pair.locator('option:checked').innerText(),strategy);
    await back();await button('写实验分析').click();
    assert.match(await analysis.inputValue(),/策略 C 相对 基线.*实际日均 463/);
    await analysis.fill('另一份未完成的分析');
    await button('取消').click();
    await q('.vw-index [data-vw-new]').click();
    assert.equal(await analysis.inputValue(),'');
    await q('.vw-editor input[name=title]').fill('未完成方案');
    await analysis.fill('原内容');
    await section('experiments');await openReport();
    await button('用当前结果写分析').click();
    const snapshot=await analysis.inputValue();
    assert.match(snapshot,/第 2 段.*周边推荐卡/);
    assert.match(snapshot,/策略 C 相对 基线.*实际日均 463/);
    assert.match(snapshot,/干预后覆盖 1\/2 天/);
    assert.match(snapshot,/分析窗口/);
    assert.equal(await q('.vw-index .vw-item').filter({hasText:'继续草稿'}).count(),3);
    await analysis.fill(snapshot+'\n复查策略 C 覆盖');
    await button('预览').click();
    await shot('analysis-preview');
    assert.equal(await q('.vw-editor textarea').isVisible(),false);
    await button('保存文档').click();
    await button('记录跟进').click();
    const form=q('#feedback-form');
    assert.equal(await form.locator('[name=text]').inputValue(),'复查策略 C 覆盖');
    assert.equal(await form.locator('[name=demandId]').inputValue(),'1001');
    assert.match(await form.locator('.v-doc-origin').innerText(),/第 2 段实验分析/);
    assert.match(await form.locator('select[name=owner] option:checked').innerText(),/林可/);
    await shot('doc-follow');
    await form.locator('[type=submit]').first().click();
    await form.waitFor({state:'hidden'});
    await section('follow');await q('.v-task a').filter({hasText:'第 2 段实验分析'}).first().click();
    await q('.vw-article').filter({hasText:'实际日均 463'}).waitFor();
    await page.reload();
    await q('.vw-article').filter({hasText:'实际日均 463'}).waitFor();
    await section('experiments');await openReport();
    await page.setViewportSize({width:390,height:844});
    await q('.v-directory-toggle').waitFor();
    await pair.selectOption({label:strategy});
    assert.ok(!await q('.exp-directory').isVisible());
    await q('#toast').waitFor({state:'hidden'});
    await page.waitForFunction(()=>document.getAnimations().every(a=>a.playState!=='running'||a.effect.getTiming().iterations===Infinity));
    await shot('mobile-report');
    await q('.v-more-toggle').click();
    assert.ok(await button('引用到报告').isVisible());
    await q('.v-more-toggle').click();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'overflow report');
    await q('.v-directory-toggle').click();
    assert.ok(await q('.exp-directory').isVisible());
    await q('.v-directory-toggle').click();
    await back();
    await page.setViewportSize({width:1360,height:840});
    // Verify manual citation inserts a separate paragraph within the template.
    await openReport();await pair.selectOption({label:strategy});
    await button('引用到报告').click();
    await button('加入草稿').click();await button('加入草稿').waitFor({state:'hidden'});
    await back();await section('docs');
    await q('.vw-index [data-vw-new]').click();
    await q('.vw-editor select').selectOption({label:'实验分析'});
    await button('插入模板').click();await button('插入最近实验引用').click();
    const cited=await analysis.inputValue();
    assert.match(cited,/^## 对比范围\n\n## 实验数据\n\n已引用快照[\s\S]+463[\s\S]+\n\n## 观察与局限/);
    await button('预览').click();
    assert.equal(await q('.vw-editor article h3').count(),4);
    await q('.vw-editor article a').getByText('核对报告').waitFor();
    page.once('dialog',d=>d.accept());await q('[data-vw=discard]').click();
    await section('experiments');await openReport();
    await q('#exp-content [data-analysis-method=ordinary]').click();
    await q('#exp-content .rd-open').click();
    const omit=q('.rd-modal[open] .rd-grid button:enabled').first();
    const date=await omit.getAttribute('data-rd-date');
    await omit.click();
    await q('.rd-modal[open] [data-rd-apply]').click();
    await q('#exp-content .rd-open em').waitFor();
    await button('用当前结果写分析').click();
    const ordinary=await analysis.inputValue();
    assert.ok(ordinary.includes('排除 '+date)&&ordinary.includes('探索性筛选')&&ordinary.includes('普通实验'));
    await shot('analysis-ordinary');
    page.once('dialog',d=>d.accept());await q('[data-vw=discard]').click();
    await section('follow');await q('.v-task, .feedback-linked').first().waitFor();
    await shot('follow');
    await section('history');await q('.v-history').waitFor();await shot('history');
    await section('docs');
    await q('.vw-article').waitFor();await shot('docs');
    await q('.vw-index [data-vw-new]').click();
    const body=q('.vw-editor textarea'), title=q('.vw-editor input[name=title]');
    await q('.vw-editor select').selectOption({label:'实验分析'});
    await q('[data-vw=template]').click();
    await q('[data-vw=summary]').click();
    assert.match(await body.inputValue(),/AD-1001/);
    await title.fill('排序策略 · 阶段复盘');
    await body.fill('## 阶段复盘\n- **第 2 段** 待核对\n- 确认 SID');
    await section('overview');await q('.v-priority').waitFor();
    await section('docs');await q('.vw-index a').filter({hasText:'排序策略 · 阶段复盘'}).first().click();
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
    console.log('PASS project navigation, stage continuity, draft recovery, Markdown, history, responsive views, project isolation and SQLite persistence');

    // In-memory demo only. A focus hint must never replay a list of eligible
    // projects or let a late response change another account's selection.
    await page.goto(url+projects);
    await today.getByText(/无法关联/).waitFor();
    const panel=q('[data-vt]'),todayReady=()=>q('[data-vt][aria-busy=false]').waitFor();
    const scopeButton=panel.getByRole('button',{name:/选范围/});
    const standupChoice=id=>q('[data-vt-row="'+id+'"] input[type=checkbox]');
    const choices=()=>q('[data-vt-row] input:checked').evaluateAll(els=>els.map(e=>e.closest('[data-vt-row]').dataset.vtRow).sort());
    const inDraft=()=>q('[data-vb-id]:checked').evaluateAll(els=>els.map(e=>e.dataset.vbId).sort());
    await scopeButton.press('Enter');
    assert.deepEqual(await choices(),['1001','1003','1004','1009']);
    await standupChoice(1004).press('Space');
    await standupChoice(1009).press('Space');
    assert.deepEqual(await choices(),['1001','1003']);
    await captureHome('standup-selection');
    await page.setViewportSize({width:390,height:844});
    await page.emulateMedia({reducedMotion:'reduce'});
    await q('.v-lead [data-vd-jump="dir"]').press('Enter');
    await search.and(q(':focus')).waitFor();
    await search.fill('AD-1004');
    await q('.v-list .v-name[href="#projects/1004"]').waitFor();
    await q('.v-list [data-vd-jump="today"]').press('Enter');
    await panel.getByRole('heading',{name:'今日工作台'}).and(q(':focus')).waitFor();
    await page.emulateMedia({reducedMotion:null});
    assert.deepEqual(await choices(),['1001','1003']);
    await day.press('Enter');
    await q('[data-vb-summary]').getByText(/已选 2 项/).waitFor();
    assert.deepEqual(await inDraft(),['1001','1003']);
    await q('[data-vb=copy]').click();
    await q('.vb-review pre').waitFor();
    const text=await q('.vb-review pre').innerText();
    assert.match(text,/推荐卡排序/);
    assert.match(text,/详情页商品图优先/);
    assert.doesNotMatch(text,/信息流广告频控优化|广告素材审核进度回传/);
    await backToProjects();await todayReady();
    assert.deepEqual(await choices(),['1001','1003']);
    assert.equal(await search.inputValue(),'AD-1004');
    // An incomplete response must neither expose stale analysis nor let the
    // remaining scheduled item become the entire draft without notice.
    await page.evaluate(()=>{
      const read=ProjectBrief.readBrief;
      ProjectBrief.readBrief=async()=>{
        ProjectBrief.readBrief=read;
        throw new Error('simulated offline response');
      };
      ProjectSpace.render();
    });
    await todayReady();
    assert.equal(await today.count(),0);
    assert.deepEqual(await choices(),['1003']);
    assert.ok(!await day.isVisible()||await day.isDisabled());
    await panel.getByRole('button',{name:/重试读取/}).press('Enter');
    await todayReady();
    assert.deepEqual(await choices(),['1001','1003']);
    console.log('PASS partial read guards the draft and retry restores the same two projects');
    // A live directory repaint may also remove one project's eligibility.
    // The other two unchecked projects must not silently re-enter the list.
    await page.evaluate(()=>{
      rows.find(row=>row.id===1003).visibility='private';
      ProjectSpace.render();
    });
    await todayReady();
    assert.deepEqual(await choices(),['1001']);
    assert.equal(await standupChoice(1003).count(),0);
    await panel.getByRole('button',{name:/清空/}).click();
    assert.deepEqual(await choices(),[]);
    assert.ok(await day.isDisabled());
    await page.evaluate(()=>ProjectSpace.render());
    await todayReady();
    assert.deepEqual(await choices(),[]);
    assert.ok(await day.isDisabled());
    await standupChoice(1001).press('Escape');
    await scopeButton.and(q(':focus')).waitFor();
    console.log('PASS explicit subset, directory jump, preview, empty selection and keyboard exit');

    // A -> B -> A is a new visit. Returning to the first profile must not
    // resurrect a pending shortcut or preselect the old project's id.
    await group('review').click();
    await scopeButton.click();
    assert.deepEqual(await choices(),['1001']);
    await day.press('Enter');
    await q('[data-vb-id="1001"]:checked').waitFor();
    const initialOwner=await page.evaluate(()=>{
      const key=workspaceState.access.preferenceOwner;
      workspaceState.access.preferenceOwner='other-demo-profile';
      return key;
    });
    await page.goBack();await todayReady();
    assert.deepEqual(await choices(),[]);
    await page.evaluate(key=>{workspaceState.access.preferenceOwner=key;ProjectSpace.render();},initialOwner);
    await todayReady();
    assert.deepEqual(await choices(),[]);
    assert.equal(await group('all').getAttribute('aria-pressed'),'true');
    assert.equal(await day.and(q(':focus')).count(),0);
    console.log('PASS prior selections and return hints expire on profile changes');

    // A pending second batch is not a revoked grant. The user still has
    // to request the next batch, including after a visit to the draft.
    await page.reload();await todayReady();
    await page.evaluate(()=>{
      const source=rows.find(r=>r.id===1001);
      const extra=Array.from({length:12},(_,i)=>({...structuredClone(source),id:2201+i,
        rank:500+i,title:'模拟实验 '+(i+1),collected:'',expEnd:revDay(reportToday(),-2),
        experimentArms:source.experimentArms.map((a,j)=>({...a,sid:'qa-'+i+'-'+j}))}));
      rows.splice(0,rows.length,source,...extra);
      ProjectSpace.render();
    });
    await todayReady();
    const moreExperiments=q('[data-vt-act=more]');
    assert.equal(await today.count(),0);
    await moreExperiments.click();await todayReady();
    await group('review').click();await scopeButton.click();
    assert.deepEqual(await choices(),['1001']);
    await day.click();await q('[data-vb-id="1001"]:checked').waitFor();
    await page.goBack();await todayReady();
    assert.equal(await today.count(),0);
    assert.ok(!await day.isVisible()||await day.isDisabled());
    await moreExperiments.click();await todayReady();
    assert.deepEqual(await choices(),['1001']);
    await day.click();await q('[data-vb-id="1001"]:checked').waitFor();
    assert.deepEqual(await inDraft(),['1001']);
    await page.evaluate(()=>{workspaceState.access.restricted=true;});
    await page.goBack();await page.evaluate(()=>ProjectSpace.render());
    assert.equal(await q('#project-space [data-vb-id],#project-space [data-vt]').count(),0);
    await page.evaluate(()=>{workspaceState.access.restricted=false;ProjectSpace.render();});
    await todayReady();
    assert.deepEqual(await choices(),[]);
    assert.equal(await group('all').getAttribute('aria-pressed'),'true');
    console.log('PASS manual batch read restores only current eligible choices, restricted mode clears the panel');

    // The second page holds a single project. On a return with a pending
    // analysis request, the temporary first page must never replace it.
    await page.reload();
    await today.getByText(/无法关联/).waitFor();
    await page.evaluate(()=>{
      const scheduled=rows.find(r=>r.id===1004);
      rows.push({...structuredClone(scheduled),id:2010,rank:120,title:'补充排期'});
      ProjectSpace.render();
    });
    await todayReady();
    await q('[data-vt-act=next]').press('Enter');
    await panel.locator(':focus').waitFor();
    const pageIds=()=>q('[data-vt-row]').evaluateAll(els=>els.map(el=>el.dataset.vtRow));
    assert.deepEqual(await pageIds(),['1009']);
    await group('all').press('Enter');
    assert.deepEqual(await pageIds(),['1009']);
    await day.press('Enter');
    await q('[data-vb-id]:checked').first().waitFor();
    assert.deepEqual(await inDraft(),['1009']);
    await page.evaluate(()=>{
      const read=ProjectBrief.readBrief;
      ProjectBrief.readBrief=(...args)=>new Promise(resolve=>{
        window.finishAnalysis=()=>{ProjectBrief.readBrief=read;resolve(read(...args));};
      });
    });
    await page.goBack();
    await page.waitForFunction(()=>typeof window.finishAnalysis==='function');
    await q('[data-vt][aria-busy=true]').waitFor();
    if(await day.isVisible()&&await day.isEnabled())await day.click();
    assert.equal(await page.evaluate(()=>location.hash),'#projects');
    await page.evaluate(()=>window.finishAnalysis());
    await todayReady();
    assert.deepEqual(await pageIds(),['1009']);
    await day.press('Enter');await q('[data-vb-id]:checked').first().waitFor();
    assert.deepEqual(await inDraft(),['1009']);
    console.log('PASS delayed analysis cannot replace the requested page with a larger list');
    await page.setViewportSize({width:1360,height:840});
    await page.goto(url+projects);await page.reload();await today.getByText(/无法关联/).waitFor();
    const latestUpdate=q('[data-v-record="1002"] .v-record-link');
    await q('[data-v-record="1002"]').scrollIntoViewIfNeeded();
    const previousHref=await latestUpdate.getAttribute('href');
    await latestUpdate.click();
    await q('.v-crumb').waitFor();
    await page.evaluate(()=>{rows.find(r=>r.id===1002).updated=new Date(Date.now()+2000).toISOString();});
    await page.goBack();
    await latestUpdate.waitFor();
    // A newer update can have exactly the same history link.
    assert.equal(await latestUpdate.getAttribute('href'),previousHref);
    await q('.v-list .v-name[href="#projects/1002"]:focus').waitFor();
    await page.evaluate(()=>{
      const scheduled=rows.find(r=>r.id===1004);
      for(let i=1;i<=7;i++)rows.push({...structuredClone(scheduled),id:2000+i,title:'附加排期 '+i,rank:125+i});
      ProjectSpace.render();
    });
    await group('due').click();
    await q('[data-vt-act=next]').click();
    const ids=()=>q('[data-vt-row]').evaluateAll(nodes=>nodes.map(e=>e.dataset.vtRow));
    const onPage=await ids();
    assert.equal(onPage.length,4);
    await page.evaluate(id=>{rows.find(r=>String(r.id)===id).visibility='private';},onPage[0]);
    await day.click();
    await q('[data-vt]').getByText(/项目范围已变化/).waitFor();
    assert.equal(await q('[data-vb-summary]').count(),0);
    assert.match(await day.innerText(),/3$/);
    assert.match(await q('[data-vt-row="'+onPage[0]+'"]').innerText(),/不带入日会/);
    assert.equal(await q('[data-vt-row]').getByText('不带入日会',{exact:true}).count(),1);
    await day.click();
    await q('[data-vb-summary]').getByText(/已选 3 项/).waitFor();
    const picked=await q('[data-vb-id]:checked').evaluateAll(nodes=>nodes.map(e=>e.dataset.vbId));
    assert.deepEqual(picked.sort(),onPage.slice(1).sort());
    await backToProjects();
    await day.and(q(':focus')).waitFor();
    assert.deepEqual(await ids(),onPage);
    assert.equal(await group('due').getAttribute('aria-pressed'),'true');
    await page.evaluate(ids=>{
      for(const row of rows)if(ids.includes(String(row.id)))row.visibility='private';
    },onPage);
    await day.click();
    await q('[data-vt]').getByText(/本页没有可带入日会/).waitFor();
    assert.equal(await day.count(),0);
    assert.equal(await q('[data-vb-summary]').count(),0);
    await page.evaluate(()=>{
      const read=ProjectBrief.readBrief;
      ProjectBrief.readBrief=async(...args)=>{
        ProjectBrief.readBrief=read;
        throw Object.assign(new Error('denied'),{status:403});
      };
      ProjectSpace.render();
    });
    await q('[data-vt]').getByText(/无权查看/).waitFor();
    assert.equal(await today.count(),0);
    assert.equal(await q('[data-vt-act=retry]').count(),0);
    await page.evaluate(()=>{workspaceState.access.publicReadOnly=true;ProjectSpace.render();});
    await q('.v-lead').getByText('只读',{exact:true}).waitFor();
    await search.fill('空结果与只读演练');
    await q('.v-empty').getByRole('button',{name:'清空搜索'}).waitFor();
    assert.equal(await q('[data-vt],[data-v2=create],.v-lead a[href="#projects/morning"]').count(),0);
    await page.setViewportSize({width:320,height:760});
    await captureHome('today-readonly');
    assert.deepEqual(errors,[]);
    console.log('PASS current page only, changed permissions, no stale results and a read-only directory');

    // Use the disposable owner's normal eligibility gates. Hold the personal
    // review response on the return visit, independently of the analysis.
    await page.setViewportSize({width:1360,height:840});
    await page.reload();await today.getByText(/无法关联/).waitFor();
    const reviewFixture=await page.evaluate(async()=>{
      const risk=rows.find(r=>r.id===1001),due=rows.find(r=>r.id===1004);
      const card=(await ProjectBrief.readBrief([risk])).items.find(c=>c.status==='needs_review');
      return {risk,due,card};
    });
    for(const scenario of ['review','subset','page']){
      await page.goto(url+'/?edition=v2&check='+scenario+'#projects');
      await q('#project-directory').waitFor();
      const paged=scenario==='page';
      assert.ok(await page.evaluate(({risk,due,card,paged})=>{
        risk.expEnd=revDay(reportToday(),8);risk.collected='';
        due.expEnd=revDay(reportToday(),-2);due.collected='';due.rank=101;
        const list=[risk,due];
        if(paged)for(let i=2;i<=4;i++)list.push({...structuredClone(due),id:2400+i,rank:100+i,
          title:'待回收 '+i,expEnd:revDay(reportToday(),-i-2)});
        rows.splice(0,rows.length,...list);workspaceState.records.demands=rows;
        workspaceState.access.demandVersions=Object.fromEntries(rows.map(r=>[r.id,1]));
        card.latestAttempt.demandVersion=1;
        const request=window.fetch;
        window.fetch=async(input,init)=>{
          const u=new URL(input.url||input,location.origin),p=u.searchParams;
          const reply=value=>new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});
          if(u.origin!==location.origin||(init?.method||'GET')!=='GET')return request(input,init);
          if(u.pathname==='/api/project-memory'&&p.get('view')==='reviews'&&p.get('summary')==='projects'){
            if(window.holdReview)await new Promise(resolve=>{window.finishReview=resolve;});
            return reply({enabled:true,pending:1,next:null,projects:[{demandId:paged?'1001':'1004',experiments:1,decisions:0}]});
          }
          // This fixture supplies only legacy brief cards. Simulate the
          // old server declining the new index, not an empty modern index.
          if(u.pathname==='/api/agent/v1/analysis-results'&&p.get('view')==='attention'){
            if(p.has('page')&&p.get('page')!=='1')throw Error('unexpected legacy page');
            return new Response('{}',{status:422,headers:{'Content-Type':'application/json'}});
          }
          if(u.pathname==='/api/agent/v1/analysis-results'&&p.get('view')==='questions'){
            const match=!paged&&p.get('ids').split(',').includes('1001');
            return reply({company:companyId,view:'questions',enabled:true,items:match?[card]:[],totals:match?{1001:1}:{},next:null});
          }
          return request(input,init);
        };
        ProjectSpace.render();
        return !demoMode&&ProjectReviews.available(paged?risk:due)&&ProjectBrief.current(card.latestAttempt,risk);
      },{...reviewFixture,paged}));
      await panel.getByText('个人复核',{exact:true}).first().waitFor();await todayReady();
      if(paged)await q('[data-vt-act=next]').click();else await group('review').click();
      if(scenario==='subset')await scopeButton.click();
      const expected=paged?['1004']:['1001','1004'];
      assert.deepEqual((await pageIds()).sort(),expected);
      await day.click();await q('[data-vb-id]:checked').first().waitFor();
      assert.deepEqual(await inDraft(),expected);
      await page.mouse.move(1,1);
      await page.evaluate(()=>{window.holdReview=true;});
      await page.goBack();await page.waitForFunction(()=>typeof window.finishReview==='function');await todayReady();
      await page.keyboard.press('Shift');
      if(await day.isVisible()&&await day.isEnabled())await day.click();
      assert.equal(await page.evaluate(()=>location.hash),'#projects',scenario);
      await page.evaluate(()=>{window.holdReview=false;window.finishReview();});
      await q('[data-vt-row="1004"]').waitFor();await todayReady();
      assert.deepEqual((await pageIds()).sort(),expected);
      if(scenario==='subset')assert.deepEqual(await choices(),expected);
      await day.click();await q('[data-vb-id]:checked').first().waitFor();
      assert.deepEqual(await inDraft(),expected);
    }
    assert.deepEqual(errors,[]);
    console.log('PASS late personal reviews cannot shrink a review group or expand a second-page draft');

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

// Disposable, local-only project space. Operate the same owner controls used by
// a PM. HTTP fixture writes model the other editor. No external IM or warehouse.
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const {existsSync,mkdirSync}=require('node:fs');
const {resolve,join}=require('node:path');
const {randomUUID}=require('node:crypto');
const {pathToFileURL}=require('node:url');

async function verify({url,password,owner}){
  const workspace=()=>owner('/api/workspace');
  const demand=async id=>(await workspace()).records.demands.find(r=>r.id===id);
  async function change(id,fields){
    const {revision,records,access}=await workspace();
    const v={...records.demands.find(r=>r.id===id),...fields};
    return owner('/api/workspace',{revision,assignmentRevision:access.assignmentRevision,changes:[{c:'demands',k:String(id),v}]});
  }
  async function write(id,body){
    const path='/api/project-memory?id='+id;
    const demandVersion=(await owner(path)).version;
    return (await owner(path,{...body,eventId:randomUUID(),demandVersion})).item;
  }
  const answer=async(id,view)=>(await owner('/api/project-memory?id='+id+'&view='+view));
  for(const [id,displayName] of [['past-owner','上期负责人'],['new-owner','本期负责人']]){
    const roster='/api/team-access',team=await owner(roster);
    await owner(roster,{revision:team.revision,operation:{type:'saveMember',id,subject:id,displayName,
      roleId:'system:member',demandIds:[],revenueScopes:[],expiresAt:null}});
  }
  const body='本期只评估附近列表。此前策略须独立复验。';
  const doc={id:'plan',kind:'方案',title:'附近列表评审',body,version:1,updated:new Date().toISOString()};
  await change(1001,{owner:'past-owner',owners:['past-owner']});
  await change(1002,{title:'搜索页卡片频控 · '+'placement'.repeat(7)});
  await change(1003,{cat:'流量策略',placements:['附近列表'],analysisMetric:'cost',projectDocs:[doc]});
  const old=await write(1001,{op:'add',kind:'hypothesis',text:'简化表单会提高有效线索率'});
  const result='有效获客成本上升，原假设未获支持';
  await write(1001,{op:'verify',id:old.id,baseVersion:1,state:'refuted',result});
  const text='仅在原入口保留意向确认';
  const decision=await write(1002,{op:'add',kind:'decision',text});
  const obsolete=await write(1002,{op:'add',kind:'decision',text:'即将过期的临时决定'});
  const out=resolve(process.argv[2]||'outputs/qa/project-lineage');mkdirSync(out,{recursive:true});
  const executablePath=[process.env.CHROME_BIN,'/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'].find(p=>p&&existsSync(p));
  const browser=await chromium.launch({headless:true,executablePath});
  const page=await browser.newPage({httpCredentials:{username:'owner',password},viewport:{width:1440,height:900},
    locale:'zh-CN',timezoneId:'Asia/Shanghai'});
  const errors=[],actions=[];
  page.setDefaultTimeout(9000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    const u=new URL(route.request().url());
    if(u.origin!==url)return route.abort();
    if(route.request().method()!=='GET')actions.push(u.pathname+'?'+(u.searchParams.get('view')||''));
    return route.continue();
  });
  const q=s=>page.locator(s),base=url+'/?edition=v2#projects/';
  const button=(el,name)=>el.getByRole('button',{name,exact:true});
  const chain=q('[data-lineage]'),project=id=>q('[data-lineage-project="'+id+'"]');
  const follow=async id=>{await page.goto(base+id+'/follow');await chain.waitFor();};
  const shot=async name=>{
    await q('#toast').waitFor({state:'hidden'});
    assert.deepEqual(errors,[]);
    assert.deepEqual(await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('[data-lineage],[data-project-citations],dialog[open]')]
      .filter(e=>e.clientWidth&&e.scrollWidth>e.clientWidth+2).map(e=>e.className)),[]);
    await page.screenshot({path:join(out,name+'.png'),animations:'disabled'});
  };
  async function link(child,parent,cancel=false){
    await follow(child);
    await button(chain,'关联上期').click();
    const select=q('[data-parent-choice]');
    await select.waitFor();
    for(const hidden of [child,1004])assert.equal(await select.locator('option[value="'+hidden+'"]').count(),0);
    await select.selectOption(String(parent));
    if(cancel){
      await button(chain,'取消').click();await select.waitFor({state:'hidden'});
      assert.equal((await answer(child,'lineage')).total,0);
      return;
    }
    await button(page,'确认关联').click();
    await project(parent).waitFor();
  }
  async function ask(question){
    const input=q('.vm-form textarea'),submit=q('.vm-form button');
    await input.fill(question);
    assert.equal(await submit.innerText(),'提问');
    await submit.click();
  }
  try{
    await link(1002,1001,true);
    await link(1002,1001);
    await link(1003,1002);
    await project(1001).getByText(result,{exact:false}).waitFor();
    assert.equal(await project(1001).count(),1);
    assert.deepEqual((await answer(1003,'lineage')).items.map(p=>[p.id,p.depth]),[['1002',1],['1001',2]]);
    assert.equal((await answer(1003,'citations')).total,0);
    await chain.scrollIntoViewIfNeeded();await shot('01-tree');
    console.log('PASS cancelled linking, private/self exclusion and a first-phase counterexample two hops away, across placements');
    await follow(1002);
    await button(chain,'基于本期新建').click();
    const upcoming=q('#reqform [data-handover]');
    await upcoming.getByText(result,{exact:false}).waitFor();
    assert.ok((await upcoming.innerText()).includes(text));
    assert.match(await upcoming.innerText(),/上溯 2 期/);
    assert.equal(await upcoming.evaluate((el,result)=>JSON.stringify([...new FormData(el.closest('form'))]).includes(result),result),false);
    await shot('01-create-third');
    await page.keyboard.press('Escape');
    await page.reload();
    await page.goto(base+'1003/docs/new');
    const panel=q('.vw-editor [data-plan-lessons]'),draft=q('.vw-editor textarea');
    await panel.locator('summary').first().click();
    await panel.getByText(result,{exact:false}).waitFor();
    assert.equal(await draft.inputValue(),'');
    await panel.locator('a[href="#projects/1001/memory/'+old.id+'/v2"]').waitFor();
    assert.ok((await panel.innerText()).includes(text));
    await shot('01-drafting');
    await page.setViewportSize({width:375,height:812});
    await panel.scrollIntoViewIfNeeded();
    await shot('01-drafting-mobile');
    await button(panel,'插入复验清单').click();
    await button(panel,'插入复验清单').click();
    const prompts=await draft.inputValue();
    assert.ok(prompts.includes('之前未获支持的假设'));
    assert.equal(prompts.match(/## 上期经验复验/g)?.length,1);
    for(const s of [result,text,old.id,'1001'])assert.equal(prompts.includes(s),false);
    await q('.vw-editor [name=kind]').selectOption({label:'笔记'});
    await panel.waitFor({state:'detached'});
    await q('.vw-editor [name=kind]').selectOption({label:'方案'});
    await panel.waitFor();
    assert.deepEqual((await demand(1003)).projectDocs,[doc]);
    await page.setViewportSize({width:1440,height:900});
    await q('[data-vw=cancel]').click();
    console.log('PASS counterexamples and decisions before creation and in the PRD, optional safe prompts only, no copied excerpts');
    await page.goto(base+'1003');
    const answered=q('.vm-answer'),counterexample=answered.locator('a[href="#projects/1001/memory/'+old.id+'/v2"]');
    for(const [question,heading] of [['上期项目有哪些反例？','上期项目'],['哪些同类实验未获支持？','类似项目']]){
      await ask(question);
      await answered.getByText(heading+' · 未获支持',{exact:true}).waitFor();
      await counterexample.waitFor();
      assert.ok((await answered.innerText()).includes(result));
      assert.match(await answered.innerText(),/上溯 2 期/);
      assert.match(await answered.innerText(),/未合并实验数据/);
      assert.equal(await answered.locator('.vl-project').count(),1);
    }
    await answered.scrollIntoViewIfNeeded();await shot('01-lessons');
    await counterexample.click();
    await q('.vm-note').filter({hasText:result}).first().waitFor();
    await follow(1003);
    console.log('PASS explicit history and analogous-project questions find the earlier refutation and exact v2, with no data pooled');
    await button(project(1002),'引用到文档').click();
    const note=q('[data-cite-note]'),document=q('[data-cite-doc]');
    await note.waitFor();await document.waitFor();
    await note.selectOption(await note.locator('option').filter({hasText:obsolete.text}).getAttribute('value'));
    await write(1002,{op:'withdraw',id:obsolete.id,baseVersion:1});
    await button(page,'确认引用').click();
    await chain.locator('[role=alert]').filter({hasText:/.+/}).waitFor();
    assert.equal((await answer(1003,'citations')).total,0);
    await page.reload();
    await page.setViewportSize({width:320,height:780});
    await button(project(1002),'引用到文档').click();
    await note.waitFor();
    assert.equal(await note.locator('option').count(),1);
    assert.ok((await note.innerText()).includes(text));
    assert.equal(await document.inputValue(),doc.id);
    await shot('02-mobile');
    await page.setViewportSize({width:1360,height:860});
    await shot('02-dialog');
    await button(page,'确认引用').click();
    const cites=q('[data-project-citations]:not([data-direction=out])');
    const original=cites.locator('a[href="#projects/1002/memory/'+decision.id+'/v1"]');
    const pinned=cites.locator('a[href="#projects/1003/docs/plan/v1"]');
    await original.waitFor();await pinned.waitFor();
    assert.equal(await cites.locator('[data-citation]').count(),1);
    assert.ok((await cites.innerText()).includes(text));
    assert.deepEqual((await demand(1003)).projectDocs,[doc]);
    await page.setViewportSize({width:375,height:810});
    await cites.scrollIntoViewIfNeeded();await shot('03-mobile');
    await pinned.click();
    await q('.vw-article').getByText(body,{exact:false}).waitFor();
    await original.waitFor();
    await page.goto(base+'1003/docs/plan');
    for(const version of [2,3]){
      const revision='仅用于第 '+version+' 版的新正文';
      await q('[data-vw=edit]').click();
      await q('.vw-editor textarea').fill(revision);
      await q('.vw-editor [type=submit]').click();
      await q('.vw-article').getByText(revision).waitFor();
    }
    const latest=(await demand(1003)).projectDocs[0];
    assert.equal(latest.version,3);
    await follow(1003);await pinned.click();
    await q('[data-editions="1"] .vw-article').getByText(body,{exact:false}).waitFor();
    await original.waitFor();
    await write(1002,{op:'withdraw',id:decision.id,baseVersion:1});
    await page.reload();
    await cites.getByText(/原记录已撤回/).waitFor();
    assert.ok(!(await cites.innerText()).includes(text));
    assert.deepEqual((await demand(1003)).projectDocs,[latest]);
    await shot('04-withdrawn');
    console.log('PASS exact document and decision versions, withdrawal warning on the original edition, no changes to authored text');
    await page.setViewportSize({width:1360,height:860});
    await follow(1001);
    await button(chain,'基于本期新建').click();
    const form=q('#reqform');
    const inherit=form.locator('[name=inheritProject]'),brief=form.locator('[data-handover]');
    assert.ok(await inherit.isChecked());
    await brief.getByText(result,{exact:false}).first().waitFor();
    assert.equal(await form.locator('[name=title]').inputValue(),'');
    assert.equal((await form.evaluate(f=>JSON.stringify([...new FormData(f)]))).includes(result),false);
    await shot('05-handover');
    await page.setViewportSize({width:375,height:812});
    await shot('05-handover-mobile');
    await page.setViewportSize({width:1360,height:860});
    const privacy=form.locator('[name=privateDemand]');
    if(await privacy.count()){
      await privacy.check();
      await brief.waitFor({state:'hidden'});
      assert.equal(await brief.textContent(),'');
      assert.ok(await inherit.isDisabled());
      await privacy.uncheck();
      await brief.getByText(result,{exact:false}).first().waitFor();
    }
    await inherit.uncheck();
    await brief.waitFor({state:'hidden'});
    assert.equal(await brief.textContent(),'');
    await inherit.check();
    await brief.getByText(result,{exact:false}).first().waitFor();
    console.log('PASS authorized prior evidence visible before creating a new phase and removed when unselected, no inherited fields');
    await form.locator('[name=title]').fill('新一轮验证');
    await form.locator('#owner-options label').filter({hasText:'本期负责人'}).click();
    await form.locator('[type=submit]').click();
    await form.waitFor({state:'hidden'});
    await page.waitForURL(/#projects\/\d+\/follow$/);
    await project(1001).waitFor();
    const next=(await workspace()).records.demands.find(r=>r.title==='新一轮验证');
    assert.deepEqual(next.owners,['new-owner']);
    assert.equal(next.owner,'new-owner');
    for(const k of ['sid','sidStart','expStart','experimentArms','sidDaily','segmentHistory','projectDocs','reportReferences','weeklyNotes'])
      assert.ok(!next[k]||!Object.keys(next[k]).length,k);
    assert.equal((await answer(next.id,'lineage')).items[0].id,'1001');
    await shot('05-next');
    console.log('PASS a new phase only carries a confirmed link, with a newly chosen owner and no copied SID, results or documents');
    await page.goto(base+'1003');await page.reload();
    let changed=false;
    await page.route('**/api/project-memory?*',async route=>{
      if(!changed&&new URL(route.request().url()).searchParams.get('view')==='lessons'){
        // Return what the first read legitimately saw. The intervening
        // revocation must invalidate the read before rendering the answer.
        const previous=await route.fetch();
        await change(1002,{visibility:'private'});changed=true;
        await route.fulfill({response:previous});
      }else await route.fallback();
    });
    await ask('上期项目有哪些反例？');
    await page.getByText(/上期依据已变化/).first().waitFor();
    assert.equal(changed,true);
    assert.equal(await counterexample.count(),0);
    await follow(1003);await page.reload();
    await button(chain,'关联上期').waitFor();
    assert.equal((await answer(1003,'citations')).total,0);
    assert.equal((await answer(1003,'lineage')).total,0);
    assert.doesNotMatch(await chain.innerText(),/搜索页卡片频控|推荐卡排序|原假设未获支持/);
    assert.equal(await q('[data-citation]').count(),0);
    assert.deepEqual(actions.filter(a=>/^\/api\/(agent|assistant|experiment-data)/.test(a)),[]);
    await shot('06-private');
    console.log('PASS privatizing the intermediate project removes both the path and citation, without an experiment or assistant write');
    await change(1003,{state:'已结束'});
    await change(1001,{archived:true});
    // Apply the same visible permission flags as a company policy. The
    // actual matrix for workspace writes is covered by the contract suite.
    let self=false;
    await page.route('**/api/workspace*',async route=>{
      if(route.request().method()!=='GET')return route.fallback();
      const response=await route.fetch(),json=await response.json();
      if(json.access){
        json.access.canEditDemandPersonnel=false;
        json.access.selfAssignSubject=self?'new-owner':null;
      }
      await route.fulfill({response,json});
    });
    const directory=base.slice(0,-1);
    await page.goto(directory);await page.reload();
    const search=q('.v-list .v-search input'),all=q('[data-v-scope="全部"]');
    await search.waitFor();
    assert.equal(await q('[data-v2=create]').count(),0);
    await page.setViewportSize({width:360,height:812});
    const writes=actions.length;
    for(const key of ['AD-1001','预算分配策略']){
      await q('[data-v-scope="进行中"]').click();
      await search.fill(key);
      assert.equal(await q('.v-list .v-table-row').count(),0);
      const more=button(q('.v-list'),'查看全部匹配');
      await more.waitFor();
      assert.match(await q('[data-v-results]').innerText(),/其他范围有 1 项匹配/);
      if(key==='AD-1001')await shot('07-other-scope');
      await more.click();
      assert.equal(await search.inputValue(),key);
      assert.equal(await all.getAttribute('aria-pressed'),'true');
      assert.equal(await q('.v-list .v-table-row').count(),1);
      assert.equal(await q('.v-list .v-name:focus').count(),1);
    }
    await search.fill('未知项目不命中');
    assert.equal(await button(q('.v-list'),'查看全部匹配').count(),0);
    await follow(1003);await button(chain,'关联上期').waitFor();
    assert.equal(await button(chain,'基于本期新建').count(),0);
    self=true;await page.reload();await button(chain,'基于本期新建').waitFor();
    await page.goto(directory);await q('[data-v2=create]').waitFor();
    assert.equal(actions.length,writes);
    console.log('PASS directory finds an ended or archived project in one move, same creation permissions for both entries, no writes');
  }catch(e){
    console.error(errors,actions,(await q('body').innerText()).slice(-940));
    await page.screenshot({path:join(out,'failure.png')});throw e;
  }finally{await browser.close();}
}

import(pathToFileURL(resolve('adapters/project/check.mjs')).href).then(m=>m.rehearseProject(verify))
  .catch(e=>{console.error(e);process.exitCode=1;});

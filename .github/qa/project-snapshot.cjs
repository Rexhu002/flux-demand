const assert=require('node:assert/strict');
const {join}=require('node:path');
module.exports=async function snapshot(page,projects,out,query){
  const id=query?7137:1001,mode=query?'sqlite':'demo',q=s=>page.locator(s);
  const errors=[],checks=[],writes=[],target=projects+'/'+id;
  if(query){
    const row={id,title:'推荐卡排序',cat:'广告体验',state:'实验中',owner:'',priority:'P1 高',created:'2025-12-01',
      updated:'2025-12-05',sidStart:'2025-12-03',placements:['feed'],sid:'sample',logs:[]};
    await query({revision:(await query()).revision,changes:[{c:'demands',k:String(id),v:row}]});
  }
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{
    const u=new URL(r.url());
    if(r.method()==='POST'&&u.pathname!=='/api/project-memory')writes.push(u.pathname);
    if(u.pathname==='/api/project-memory'&&u.searchParams.get('view')==='versions')checks.push(u.href);
  });
  await page.addInitScript(()=>{
    window.copies=[];
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
      writeText:async text=>{if(window.clipDenied)throw Error('拒绝');window.copies.push(text);}
    }});
  });
  const entry=(cmd,notify=false)=>page.evaluate(async({id,cmd,notify})=>{
    const prev=ProjectSync.announce;
    if(!notify)ProjectSync.announce=()=>{};
    try{return await FlowMemoryStore.open(rows.find(r=>r.id===id)).save(cmd);}
    finally{ProjectSync.announce=prev;}
  },{id,cmd,notify});
  await page.goto(target);await q('[data-v-feed] a').first().waitFor();
  const brief=q('[data-memory-brief]'),btn=q('#project-space [data-copy-project]'),input=q('.vm-form textarea');
  const copies=()=>page.evaluate(()=>window.copies);
  const see=(node,re)=>node.filter({hasText:re}).first().waitFor({timeout:4900});
  const copy=async()=>{await btn.click();await page.waitForFunction(()=>!document.querySelector('#project-space [data-copy-project][aria-busy]'));};
  const prev=await entry({op:'add',kind:'progress',text:'原计划周四核验样本'},true);
  await see(brief,/原计划周四核验样本/);
  await input.fill('未完成的讨论记录');
  await entry({op:'withdraw',id:prev.id,baseVersion:1});
  await copy();
  assert.deepEqual(await copies(),[],'a silent withdrawal must never land on the clipboard');
  const warning=q('[data-v-copy-status]');
  await see(warning,/手记有更新.*未复制/);
  assert.doesNotMatch(await brief.innerText(),/原计划周四核验样本/);
  const keep=await entry({op:'add',kind:'decision',text:'新安排是周末复核分组'},true);
  await see(brief,/新安排是周末复核/);
  const count=checks.length;
  await copy();assert.equal((await copies()).length,1);
  assert.equal(checks.length-count,query?1:0);
  const [article]=await copies();
  assert.match(article,/决定.*v1.*周末复核/);assert.doesNotMatch(article,/原计划|未完成的讨论记录/);
  await entry({op:'correct',kind:'decision',id:keep.id,baseVersion:1,text:'周三复核分组，不更改投放。'});
  await copy();await see(warning,/手记有更新/);
  await see(brief,/周三复核/);assert.equal((await copies()).length,1);
  await page.setViewportSize({width:375,height:760});
  if(query){
    const date='2026-12-01T01:00:00.000Z',k='feedback-snapshot';
    const v={id:k,demandId:id,text:'请研发复核记录范围',owner:'',dueDate:'',meetingDate:'2026-12-01',
      meeting:'',status:'待跟进',createdAt:date,updatedAt:date,updates:[]};
    const save=async v=>query({revision:(await query()).revision,changes:[{c:'feedback',k,v}]});
    await q('.v-saves [data-memory=question]').click();
    await see(q('.vm-answer'),/周三复核/);
    await save(v);
    await q('.vm-answer [data-memory=draft]').click();
    await see(q('.vm-output'),/跟进已更新，未创建草稿/);
    assert.equal(await q('.vw-editor').count(),0);
    await copy();
    await see(warning,/跟进已更新.*未复制/);assert.equal((await copies()).length,1);
    assert.equal(await btn.isDisabled(),true);
    assert.equal(await q('.v-priority .vm-next').isVisible(),false);
    await warning.scrollIntoViewIfNeeded();await q('#toast').waitFor({state:'hidden'});
    await page.screenshot({path:join(out,'snapshot-'+mode+'-change.png')});
    await warning.getByRole('button',{name:'刷新项目'}).click();
    await see(q('.v-priority'),/请研发复核记录范围/);
    await q('[data-v-feed] a').first().waitFor();
    assert.equal(await input.inputValue(),'未完成的讨论记录');
    await save({...v,text:'修订后的讨论事项'});
    await copy();await see(warning,/跟进已更新.*未复制/);
    await warning.locator('button').click();await see(q('.v-priority'),/修订后的讨论事项/);
    await q('[data-v-feed] a').first().waitFor();
    assert.equal((await copies()).length,1);
    const versions=url=>url.pathname==='/api/project-memory'&&url.searchParams.get('view')==='versions';
    await page.route(versions,r=>r.fulfill({status:503,json:{error:'内部服务细节'}}),{times:1});
    await copy();
    await see(warning,/暂时无法核对.*未复制/);
    assert.doesNotMatch(await warning.innerText(),/内部服务细节/);
    assert.equal((await copies()).length,1);
  }
  await copy();
  const second=await copies();assert.equal(second.length,2);
  assert.match(second[1],/v2.*周三复核/);assert.doesNotMatch(second[1],/周末复核|原计划|研发复核记录范围|未完成的讨论记录/);
  if(query)assert.match(second[1],/修订后的讨论事项/);
  assert.equal(await input.inputValue(),'未完成的讨论记录');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await page.evaluate(()=>{window.clipDenied=true;});await copy();
  const fallback=q('#report-copy-text');await fallback.waitFor();
  assert.equal(await fallback.inputValue(),second[1]);
  await page.keyboard.press('Escape');
  await fallback.waitFor({state:'hidden'});
  await page.evaluate(()=>{
    window.clipDenied=false;
    const verify=ProjectContext.verifySummary;
    ProjectContext.verifySummary=async(...args)=>{
      const fresh=await verify(...args);
      return new Promise(resolve=>{window.finishSnapshot=()=>resolve(fresh);});
    };
  });
  const requests=checks.length;
  await btn.click();await page.waitForFunction(()=>!!window.finishSnapshot);
  assert.equal(await btn.isDisabled(),true);
  await btn.evaluate(b=>b.click());
  await q('.v-crumb a').click();
  await btn.waitFor({state:'detached'});
  await page.evaluate(()=>window.finishSnapshot());
  await page.evaluate(()=>new Promise(requestAnimationFrame));
  assert.equal(checks.length-requests,query?1:0);
  assert.deepEqual(await copies(),second);
  assert.ok(checks.every(url=>url.includes('work=1')&&url.includes('shared=1')&&!decodeURIComponent(url).includes('复核')));
  assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
  console.log('PASS '+mode+' project summary copy, new and amended work, withdrawal, correction, preserved input, denial, unmount, one preflight');
};

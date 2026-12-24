// Run in a fresh context against the V2 rehearsal, without external connections.
const assert=require('node:assert/strict');
const {join}=require('node:path');
module.exports=async function attention(page,projects,out){
  const q=s=>page.locator(s),act=k=>q('[data-va="'+k+'"]'),errors=[],outside=[];
  page.setDefaultTimeout(6000);
  page.on('pageerror',e=>{console.error(e.stack);errors.push(e.message);});
  page.on('request',r=>{if(/\/api\/(?:project-memory|assistant|agent|workspace|experiment-data)/.test(r.url()))outside.push(r.url());});
  const screen=async name=>{
    await q('#toast').waitFor({state:'hidden'});
    await page.evaluate(()=>Promise.all(document.getAnimations().filter(a=>a.effect?.getTiming().iterations===1).map(a=>a.finished.catch(()=>null))));
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'overflow '+name);
    await page.screenshot({path:join(out,'attention-'+name+'.png')});
  };
  const body=q('.vw-editor textarea'),brief=q('[data-va-inline]'),analysis=q('[data-kind="analysis"][data-va-id]');
  const text=async (where,pattern)=>where.filter({hasText:pattern}).first().waitFor();
  const enter=async v=>{
    await q('.vm-form textarea').fill(v);await q('.vm-form button').click();
    await text(q('.vm-output'),/已记录/);
  };
  try{
    await page.goto(projects);
    const agent=q('#project-inbox'),reply=agent.locator('.pc-assistant').last();
    await q('.top [data-agent-chat]').click();
    await agent.locator('[data-talk=focus]').click();
    await text(reply,/共享项目需要关注/);
    assert.equal(await reply.locator('[data-pc-write]').count(),0);
    await screen('chat');
    await agent.locator('[data-dismiss]').click();
    await q('a[href="#projects/attention"]').click();
    await text(q('[data-va-board]'),/推荐卡排序/);
    const proposal=q('.va-lines [data-kind=proposal]').filter({hasText:'推荐卡排序'});
    await text(proposal,/实验分组或流量/);
    assert.doesNotMatch(await proposal.innerText(),/B3|策略项目群/);
    await screen('board');
    await proposal.locator('[data-va=act]').click();
    await text(q('#project-inbox .pi-body'),/如流/);
    await q('#project-inbox [data-dismiss]').click();
    await q('.va-filters select').selectOption('analysis');
    await q('.va-filters input').fill('推荐卡排序');
    await text(analysis,/干预后 1\/2/);assert.equal(await analysis.count(),1);
    await act('evidence').first().click();await text(q('.va-proof'),/策略 C/);
    await screen('evidence');
    await act('snooze').first().click();
    await text(act('later'),/1/);
    await act('later').click();await act('restore').first().waitFor();
    await q('.va-project a').first().click();
    await text(brief,/条已收起/);await page.reload();
    await text(brief,/条已收起/);
    await q('.vm-form textarea').fill('今天要关注什么');
    assert.equal(await q('.vm-form button').innerText(),'提问');
    await q('.vm-form button').click();await text(q('.vm-answer'),/1 条已收起/);
    assert.doesNotMatch(await q('.vm-answer').innerText(),/可先写分析/);
    await q('.vm-answer [data-memory=dismiss]').click();
    await act('expand').click();await act('restore').click();
    await text(brief,/可先写分析/);await act('expand').click();await screen('overview');
    await enter('我怀疑素材组合影响策略 C 的消耗');
    await act('act').first().click();
    assert.match(await body.inputValue(),/第 2 段[\s\S]*外部取数[\s\S]*DID[\s\S]*策略 C.*463[\s\S]*干预后 1\/2 天/);
    await body.fill((await body.inputValue())+'\n核对其余完整日。');
    await q('.v-tabs a[href$="/overview"]').click();
    await act('act').first().click();assert.match(await body.inputValue(),/核对其余完整日/);
    await q('.vw-editor [type=submit]').click();
    await text(q('.vw-article'),/全部版位概览/);await screen('record');
    await q('.v-tabs a[href$="/overview"]').click();
    await text(brief,/素材组合影响/);assert.equal(await analysis.count(),0);
    assert.doesNotMatch(await brief.innerText(),/等数据齐全/,'conditions in a pending hypothesis may not be silently ignored');
    await act('act').first().click();const dialog=q('.vm-dialog[open]');
    await dialog.waitFor();
    assert.equal(await dialog.locator('[name=state]').inputValue(),'');
    assert.match(await dialog.locator('[name=doc] option:checked').innerText(),/第 2 段实验分析/);
    await screen('review');
    await dialog.locator('select[name=state]').selectOption('refuted');
    await dialog.locator('[type=submit]').click();await text(q('.vm-note'),/未获支持/);
    await q('.v-tabs a[href$="/overview"]').click();
    await text(q('.v-priority'),/先保留基线/);assert.equal(await brief.isVisible(),false);
    const button=q('[data-v2=refill]');
    await q('.vm-form textarea').fill('等我再核对一遍');
    await button.click();
    await text(brief,/等数据齐全/);
    await text(q('.v-comparison').first(),/干预后 2\/2/);
    assert.equal(await q('.vm-form textarea').inputValue(),'等我再核对一遍');
    await act('expand').click();await text(analysis,/新的配对日/);
    await analysis.locator('[data-va=evidence]').click();await text(analysis,/策略 C/);
    await screen('refilled');
    await q('.v-heading [data-agent-chat]').click();
    await agent.locator('[data-talk=focus]').click();
    await text(reply,/本项目需要关注/);await text(reply,/假设复核/);
    await text(reply,/新的配对日/);await screen('chat-project');
    await agent.locator('[data-dismiss]').click();
    await analysis.locator('a').filter({hasText:'上次分析'}).click();
    await text(q('.vw-article'),/干预后 1\/2 天/);
    await q('.v-tabs a[href$="/overview"]').click();
    await button.click();await text(q('.v-comparison').first(),/干预后 1\/2/);
    assert.equal(await brief.isVisible(),false);
    await enter('项目已暂停');await text(brief,/仍为「实验中」/);await act('act').first().click();
    const chat=q('#project-inbox .pc-compose textarea');
    await chat.waitFor();assert.equal(await chat.inputValue(),'状态改为暂停');
    await q('#project-inbox [data-dismiss]').click();
    await act('evidence').first().click();await act('skip').first().click();
    await enter('目前卡在数据核对，需要排查缺口');
    await act('active').click();await text(brief,/卡在数据核对/);
    await page.setViewportSize({width:390,height:844});await screen('mobile');
    await q('.v-crumb a').first().click();await q('a[href="#projects/attention"]').click();
    await q('.va-filters select').selectOption('');
    await text(q('.va-board'),/卡在数据核对/);
    await screen('mobile-board');
    await q('.va-lines [data-kind=blocker] [data-va=act]').first().click();
    assert.equal(await q('#feedback-form textarea[name=text]').inputValue(),'目前卡在数据核对，需要排查缺口');
    await q('#feedback-form .primary').click();
    await text(q('.va-board'),/已收起/);
    assert.equal(await q('#detail[open]').count(),0);
    assert.equal(await q('.va-board [data-kind=blocker]').count(),0);
    await page.setViewportSize({width:1360,height:840});
    await q('.va-project a[href="#projects/1001"]').first().click();
    await q('.v-priority [data-feedback-id]').first().click();
    await q('#feedback-form [name=status]').selectOption('已处理');
    await q('#feedback-form textarea[name=note]').fill('已核对策略 C 的数据分区。');
    await q('#feedback-form .primary').click();
    await text(brief,/核对解决情况/);
    await q('[data-kind=blocker][data-va-id] [data-va=act]').click();
    await text(dialog,/已核对策略 C/);await screen('resolved');
    await dialog.locator('[type=submit]').click();
    await text(q('.vm-note'),/已解决/);
    await q('.v-tabs a[href$="/overview"]').click();
    await text(brief,/条已收起/);
    assert.equal(await brief.locator('[data-kind=blocker]').count(),0);
    assert.deepEqual(errors,[]);assert.deepEqual(outside,[]);
    console.log('PASS attention, snooze across reload, draft reuse, proof/version, linked hypothesis, user-only state preview, follow-up and mobile');
  }catch(e){
    console.log((await page.locator('body').innerText()).slice(-580));await page.screenshot({path:join(out,'attention-failure.png')});
    throw e;
  }
};

// SQLite holds the demand, notes and analysis. Only the external summary GET
// is a synthetic response, to control watermarks without an external platform.
module.exports.database=async (page,url,query,out)=>{
  const sample={id:4700,title:'完整日复核',owner:'',cat:'广告体验',priority:'P1 高',state:'实验中',
    placements:['feed'],sid:'b',sidStart:'2020-11-19',expStart:'2020-11-20',expEnd:'2020-11-21',
    experimentArms:[{role:'control',name:'对照组',sid:'a',strategy:'原策略',share:50},
      {role:'treatment',name:'实验组',sid:'b',strategy:'调整',share:50}],
    created:'2020-11-19',updated:'2020-11-20',logs:[],rank:2};
  const start=await query();
  const personal={...sample,id:4701,title:'私人项目',visibility:'private'};
  await query({revision:start.revision,changes:[sample,personal].map(v=>({c:'demands',k:String(v.id),v}))});
  const requests=[],issues=[];
  let through='2020-11-20',spend=120,failed=false,wrongStage=false,broken=false;
  const q=s=>page.locator(s),attention=q('[data-va-inline]'),act=k=>q('[data-va="'+k+'"]'),section=k=>q('.v-tabs a[href$="/'+k+'"]');
  page.on('pageerror',err=>issues.push(err.message));page.setDefaultTimeout(7500);
  await page.route('**/api/experiment-data?*',async r=>{
    const req=r.request(),params=new URL(req.url()).searchParams;
    if(params.get('view')!=='summaries')return r.fallback();
    requests.push([req.method(),params.get('ids')]);
    if(broken)return r.fulfill({status:503,json:{error:'模拟读取失败'}});
    return r.fulfill({json:{enabled:true,runs:[{demand:4700,segment:wrongStage?2:1,configVersion:'fixture-1',
      aggregation:'source_group_sum',arms:[{id:'ctrl',name:'对照',role:'control'},{id:'test',name:'实验',role:'treatment'}],
      placements:[{placement:'feed',status:'ready',failed}],overview:{first:'2020-11-20',last:through,places:1,didPairs:[],
        pairs:[{split:true,control:'ctrl',treatment:'test',first:'2020-11-20',last:through,n:through==='2020-11-20'?1:2,
          a:{spend:100,impressions:200,clicks:10,deep:4},b:{spend,impressions:300,clicks:12,deep:5}}]}}]}});
  });
  const notify=async()=>page.evaluate(()=>{
    for(let i=0;i<12;i++)document.dispatchEvent(new CustomEvent('experiment-data-refresh',
      {detail:{company:'default',demandId:'4700',segment:1,reason:'auto'}}));
  });
  const text=async (target,re)=>target.filter({hasText:re}).first().waitFor();
  const target=url+'/?edition=v2#projects/4700';
  await page.goto(target);
  await text(attention,/有效 1\/2 天/);
    assert.equal(await q('[data-v2=refill]').count(),0);
  assert.deepEqual(requests,[['GET','4700']]);
  await q('.vm-prompts [data-question*="关注"]').click();
  await text(q('.vm-answer'),/有效 1\/2 天/);
  assert.deepEqual(requests,[['GET','4700']],'question reuses the visible summary');
  await q('.vm-form textarea').fill('我怀疑消耗变化来自新品。等数据齐全后再复核。');
  await q('.vm-form button').click();await text(q('.vm-output'),/已记录 · 待验证/);
  await act('act').first().click();await q('.vw-editor textarea').waitFor();
  await q('.vw-editor [type=submit]').click();await text(q('.vw-article'),/全部版位概览/);
  const saved=await query(),row=saved.records.demands.find(r=>r.id===4700);
  assert.equal(row.projectDocs[0].basis.last,through);
  assert.equal(row.projectDocs[0].basis.source,'external');
  await section('overview').click();
  await text(q('.v-comparison').first(),/有效 1\/2 天/);
  await text(q('.v-priority'),/等数据齐全/);
  assert.equal(await attention.isVisible(),false);
  const n=requests.length;
  through='2020-11-21';spend=140;await notify();
  await text(attention,/新品/);await act('expand').click();
  await text(attention,/新的配对日/);
  assert.equal(requests.length,n+1,'coalesced summary reads');
  await page.screenshot({path:join(out,'attention-updated.png')});
  await q('[data-va-id][data-kind=analysis] [data-va=evidence]').click();
  await q('[data-va-id][data-kind=analysis] [data-va=skip]').click();
  const analysis=q('[data-va-id][data-kind=analysis]');
  await analysis.waitFor({state:'detached'});
  spend=130;await notify();
  await text(analysis,/新的配对日/);
  await q('[data-va-id][data-kind=analysis] [data-va=evidence]').click();await text(q('.va-measures'),/\+30%/);
  failed=true;await notify();await attention.waitFor({state:'hidden'});
  failed=false;wrongStage=true;await notify();await q('experiment-availability[data-demand="4700"][data-compact-ready]').waitFor({state:'detached'});
  assert.equal(await attention.isVisible(),false);
  wrongStage=false;await notify();await text(attention,/新品/);
  broken=true;await notify();await attention.waitFor({state:'hidden'});
  await text(q('.summary-read-warning'),/刷新失败/);
  broken=false;
  await page.goto(url+'/?edition=v2#projects/attention');
  await text(q('.va-board'),/完整日复核/);
  await text(q('.va-board'),/私人项目/);
  assert.match(await q('.va-board').innerText(),/新的配对日/);
  await q('.top [data-agent-chat]').click();
  await q('#project-inbox [data-talk=focus]').click();
  const assistant=q('#project-inbox .pc-assistant').last();
  await text(assistant,/完整日复核/);assert.doesNotMatch(await assistant.innerText(),/私人项目/);
  await assistant.locator('[data-pc-source]').filter({hasText:'查看项目提醒'}).click();
  assert.equal(await q('[data-va-shared]').isChecked(),true);
  await text(q('.va-board'),/完整日复核/);
  assert.doesNotMatch(await q('.va-board').innerText(),/私人项目/);
  assert.ok(requests.every(r=>r[1]==='4700'),'private project never queried externally');
  const stop=requests.length;
  await page.goto(url+'/?edition=v2#projects/4700/docs');
  await text(q('.vw-article'),/全部版位概览/);await notify();
  assert.equal(await q('.vw-article').getByText(/140\.00/).count(),0,'original snapshot unchanged');
  assert.equal((await query()).revision,saved.revision,'signals did not mutate the workspace');
  assert.equal(requests.length,stop);
  assert.ok(requests.every(r=>r[0]==='GET'));
  assert.deepEqual(issues,[]);
  console.log('PASS SQLite document scope, incomplete → full paired days, 12 signals → one read, numeric changes, failed reads, stale segment, no replay writes');
};

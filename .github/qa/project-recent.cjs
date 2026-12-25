const assert=require('node:assert/strict');
const {join}=require('node:path');

module.exports=async function recent(page,projects,out,query){
  const id=query?6241:1001,target=projects+'/'+id,name=query?'SQLite':'demo';
  const requests=[],errors=[],q=s=>page.locator(s);
  const shot=s=>page.screenshot({path:join(out,'recent-'+name+'-'+s+'.png')});
  const record=q('[data-v-record="'+id+'"]'),link=record.locator('a');
  const see=(node,re)=>node.filter({hasText:re}).first().waitFor({timeout:4600});
  const ready=()=>link.waitFor({timeout:4600});
  const here=()=>page.locator('.v-crumb a').click();
  // Returning from a saved document can leave its own search field on
  // screen for one frame. Wait for the directory, then verify the filter
  // before following the record (the same badge was in the unfiltered list).
  const input=q('.v-list [aria-label="搜索项目"]');
  const search=async()=>{
    await input.fill('AD-'+id);
    assert.equal(await q('.v-table-row').count(),1);
    assert.equal(await record.count(),1);
  };
  const entry=async text=>{
    // The overview has its own composer. A hash navigation can leave it visible
    // until the next frame. Target the memory page before typing or submitting.
    const editor=q('.vm-layout .vm-form'),input=editor.locator('textarea');
    await input.fill(text);
    assert.equal(await input.inputValue(),text);
    await editor.locator('[type=submit]').click();
    await see(q('.vm-layout .vm-output'),/已记录/);
    const card=q('.vm-list .vm-note').first();
    await see(card,new RegExp(text));
    return card.getAttribute('data-record');
  };
  page.on('pageerror',err=>errors.push(err.message));
  page.on('request',r=>{
    const url=new URL(r.url());
    if(url.pathname==='/api/project-memory'&&url.searchParams.get('view')==='signals'){
      assert.equal(r.method(),'GET');assert.equal(url.searchParams.get('activity'),'1');
      requests.push(url.searchParams.get('ids').split(','));
    }
  });
  if(query){
    // Many matches but only a small, visible slice should be fetched.
    const changes=Array.from({length:65},(_,i)=>({c:'demands',k:String(id+i),v:{id:id+i,
      title:'目录回归 · '+(i+1)+(i?'':' · 信息流推荐卡排序实验方案与素材消耗复盘'),priority:'P1 高',cat:'广告体验',owner:'',state:'待排期',
      created:'2025-12-01',updated:'2025-12-02',logs:[],rank:id+i,
      projectDocs:i?[]:[{id:'one',title:'原始方案',kind:'方案',body:'按完整日复核',version:1,updated:'2025-12-05T08:04:00Z'}]}}));
    await query({revision:(await query()).revision,changes});
  }
  await page.goto(projects);
  await input.waitFor();
  if(query){
    await input.fill('目录回归');
    await ready();
    assert.equal(await q('.v-table-row').count(),65);
    assert.ok(requests.at(-1).length>1&&requests.at(-1).length<=50);
    assert.equal(requests.at(-1).includes(String(id+64)),false);
    assert.match(await link.innerText(),/文档更新/);
    await link.click();await see(q('[data-paper]'),/按完整日复核/);
    assert.ok(page.url().endsWith('/docs/one/v1'));
    await here();
  }
  await search();await ready();
  const first=await link.getAttribute('href');
  await q('.v-table-row').click();
  await q('.v-tabs a[href$="/memory"]').click();
  const key=await entry('今天决定先完成双端核对');
  await here();await see(link,/项目决定/);
  assert.equal(await link.getAttribute('href'),'#projects/'+id+'/memory/'+key+'/v1');
  assert.doesNotMatch(await q('.v-table-row').innerText(),/双端核对/);
  // In the full rehearsal other projects have earlier due dates. Off-screen
  // rows deliberately do not fetch badges until they enter the viewport.
  await input.clear();
  if(query)await record.scrollIntoViewIfNeeded();
  await ready();await shot('desktop');
  await input.scrollIntoViewIfNeeded();
  await search();await ready();
  for(const w of [1024,768,390,320]){
    await page.setViewportSize({width:w,height:780});
    await page.evaluate(async()=>{await new Promise(r=>requestAnimationFrame(r));await Promise.all(
      document.getElementById('sidebar').getAnimations().map(a=>a.finished.catch(()=>{})));});
    const positions=await page.evaluate(()=>{
      const a=document.querySelector('.v-name').getBoundingClientRect(),b=document.querySelector('.v-record-link').getBoundingClientRect();
      return {overflow:document.documentElement.scrollWidth>innerWidth+1,title:a.width,tap:b.height,end:b.right};
    });
    assert.equal(positions.overflow,false,'page overflow at '+w);
    assert.ok(positions.tap>=32&&positions.title>=(w<=390?157:100)&&positions.end<=w+1,JSON.stringify(positions));
    if(w===390)await shot('mobile');
  }
  await link.focus();await page.keyboard.press('Enter');
  const edition=q('.vm-list .vm-note').first();
  await see(edition,/双端核对/);assert.ok(page.url().endsWith('/memory/'+key+'/v1'));
  await q('.v-tabs a[href$="/memory"]').click();
  const change=async(op,text)=>{
    await edition.locator('[data-memory='+op+']').click();
    const dialog=q('.vm-dialog[open]');
    if(text)await dialog.locator('textarea').first().fill(text);
    await dialog.locator('[type=submit]').click();
    await dialog.waitFor({state:'hidden'});
  };
  await change('correct','今天决定先完成两组分层核对');
  await see(edition,/分层核对/);await here();
  await see(link,/手记更正/);assert.ok((await link.getAttribute('href')).endsWith('/'+key+'/v2'));
  await q('.v-name').click();await q('.v-tabs a[href$="/memory"]').click();
  await see(edition,/分层核对/);await change('withdraw');
  await here();await ready();
  assert.equal(await link.getAttribute('href'),first);
  await page.setViewportSize({width:1360,height:840});
  if(query){
    let down=true;
    await page.route('**/api/project-memory?*',r=>down&&r.request().url().includes('view=signals')?
      r.fulfill({status:503,json:{error:'temporarily unavailable'}}):r.fallback());
    const refresh=()=>page.evaluate(id=>document.dispatchEvent(new CustomEvent('project-memory-changed',
      {detail:{key:ProjectSpace.userKey(),id}})),id);
    await refresh();await see(record,/读取失败/);
    assert.equal(await link.count(),0);
    down=false;
    const previous=requests.length;
    await record.locator('button').click();
    await ready();assert.equal(await link.getAttribute('href'),first);
    assert.deepEqual(requests.slice(previous),[[String(id)]]);
    await page.evaluate(id=>{
      for(let i=0;i<2;i++)document.dispatchEvent(new CustomEvent('project-memory-changed',
        {detail:{key:'another-space',id}}));
    },id);
    const before=requests.length;
    await page.waitForTimeout(190);
    assert.equal(requests.length,before);
    assert.ok(requests.every(ids=>ids.length<=50&&ids.length===new Set(ids).size));
    // A second client changed the project itself, without a note edit.
    // Until the user reloads the authorized workspace, no old link is kept.
    const workspace=await query(),v=workspace.records.demands.find(x=>x.id===id);
    const updated='2025-12-08T04:11:08.000Z';
    await query({revision:workspace.revision,changes:[{c:'demands',k:String(id),v:{...v,
      updated,logs:[{at:updated,text:'状态由「待排期」调整为「开发中」'}],state:'开发中'}}]});
    await refresh();await see(record,/重新核对/);
    assert.equal(await link.count(),0);
    await record.locator('button').click();await see(link,/状态变更/);
    assert.equal(await input.inputValue(),'AD-'+id);
    await link.click();await q('.v-history').waitFor();
    assert.ok(page.url().endsWith('/history/changes'));
  }else assert.equal(requests.length,0);
  assert.deepEqual(errors,[]);
  console.log('PASS '+name+' project directory, dated activity, specific versions and withdrawal fallback, navigation and four widths');
};

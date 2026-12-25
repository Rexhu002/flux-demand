const assert=require('node:assert/strict');
const {join}=require('node:path');
module.exports=async function feed(page,projects,out,query){
  const id=query?6310:1001,mode=query?'sqlite':'demo',q=s=>page.locator(s),errors=[],calls=[];
  const target=projects+'/'+id,shot=name=>page.screenshot({path:join(out,'feed-'+mode+'-'+name+'.png')});
  const wait=(node,re)=>node.filter({hasText:re}).first().waitFor({timeout:4500});
  if(query){
    const updated='2025-12-04T01:10:00Z',row={id,title:'推荐卡排序',cat:'广告体验',state:'实验中',owner:'',priority:'P1 高',
      created:'2025-11-23',updated,sidStart:'2025-11-27',placements:['feed'],sid:'sample',logs:[{at:updated,text:'新建项目文档「实验记录」'}],
      projectDocs:[{id:'first',title:'实验记录',updated,body:'只在文档中显示',kind:'实验分析',version:1}]};
    await query({revision:(await query()).revision,changes:[{c:'demands',k:String(id),v:row}]});
  }
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{
    const url=new URL(r.url());
    if(url.pathname==='/api/project-memory'&&r.method()==='GET')calls.push(url.searchParams.get('view'));
  });
  await page.goto(target);
  const feed=q('[data-v-feed]'),first=feed.locator('a').first(),brief=q('[data-memory-brief]');
  await first.waitFor();
  if(query){
    assert.deepEqual(calls,['overview']);assert.match(await first.innerText(),/实验分析/);
    assert.equal(await feed.locator('a').filter({hasText:'实验记录'}).count(),1);
    assert.doesNotMatch(await feed.innerText(),/只在文档中显示/);
    await first.click();await wait(q('[data-paper]'),/只在文档中显示/);
    await q('.v-tabs a[href$="/overview"]').click();await first.waitFor();
  }
  const {key,step}=await page.evaluate(async id=>{
    const row=rows.find(r=>r.id===id),store=FlowMemoryStore.open(row);
    const idea=await store.save({op:'add',kind:'decision',text:'先检查两组覆盖，再约复盘'});
    const step=await store.save({op:'add',kind:'progress',text:'已完成端上校验，<b>待复核</b>'});
    return {key:idea.id,step:step.id};
  },id);
  await wait(first,/已完成端上校验/);
  assert.equal(await feed.locator('b').filter({hasText:'待复核'}).count(),0);
  await page.evaluate(async({id,step})=>{
    await FlowMemoryStore.open(rows.find(r=>r.id===id)).save({op:'correct',id:step,baseVersion:1,kind:'progress',text:'已完成两端校验'});
  },{id,step});
  await wait(first,/手记更正.*v2/s);
  assert.equal(await first.getAttribute('href'),'#projects/'+id+'/memory/'+step+'/v2');
  assert.doesNotMatch(await feed.innerText(),/已完成端上校验/);
  const edit=q('.vm-form textarea');
  await edit.fill('未发送的个人草稿');
  if(!query){
    await page.evaluate(async id=>{
      const row=rows.find(r=>r.id===id),store=FlowMemoryStore.open(row);
      const item={id:'mock-intake',origin:'message',occurredAt:'2026-11-21T08:22:00Z',kind:'blocker',
        label:'模拟群',segment:activeSegment(row).number,text:'回传分区还没补齐'};
      await store.simulate(item,{kind:'blocker',text:'已联系研发，等待分区补齐'});
      ProjectSync.announce(store.key,id);
    },id);
    await wait(first,/群消息收录.*已联系研发.*原消息 2026-11-21 16:22/s);
    assert.doesNotMatch(await feed.innerText(),/回传分区还没补齐/);
    assert.deepEqual(calls,[]);
  }else{
    await page.evaluate(async({id,step})=>{
      await FlowMemoryStore.open(rows.find(r=>r.id===id)).save({op:'withdraw',id:step,baseVersion:2});
    },{id,step});
    await wait(first,/先检查两组覆盖/);
    assert.doesNotMatch(await feed.innerText(),/已完成两端校验/);
  }
  assert.equal(await edit.inputValue(),'未发送的个人草稿');
  assert.equal(await feed.locator('a').count(),3);
  await feed.scrollIntoViewIfNeeded();await shot('desktop');
  await page.setViewportSize({width:360,height:780});await feed.scrollIntoViewIfNeeded();
  await page.waitForFunction(()=>document.querySelector('#sidebar').getBoundingClientRect().right<=1);
  await shot('mobile');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  const source=await first.getAttribute('href');
  await first.click();await q('.vm-list .vm-note').first().waitFor();
  if(query)assert.ok(source.endsWith('/'+key+'/v1'));
  await q('.v-crumb a').click();await q('.v-list [aria-label="搜索项目"]').fill('AD-'+id);
  const recent=q('[data-v-record="'+id+'"] a');await recent.waitFor();
  assert.equal(await recent.getAttribute('href'),source);
  if(query){
    await recent.click();await q('.v-tabs a[href$="/overview"]').click();await wait(first,/先检查两组覆盖/);
    await page.route('**/api/project-memory?*',r=>r.request().url().includes('view=overview')?
      r.fulfill({status:503,json:{error:'原始错误不可见'}}):r.fallback());
    await page.evaluate(id=>ProjectSync.invalidate(ProjectSpace.userKey(),id),id);
    await wait(brief,/重新读取/);
    assert.equal(await feed.locator('a').count(),0);
    assert.doesNotMatch(await feed.innerText(),/先检查两组覆盖|原始错误/);
    assert.equal(await edit.inputValue(),'未发送的个人草稿');
  }
  assert.deepEqual(errors,[]);
  console.log('PASS '+mode+' same edition in overview and directory, explicit origin clocks, withdrawal fallback, retained draft and mobile');
};

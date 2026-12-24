const {join}=require('node:path');
const assert=require('node:assert/strict');
// Two local tabs, but deliberately suppress the cross-tab notification as if
// their actions came from two independent devices on the company server.
module.exports=async function versions(page,projects,out,query){
  assert.equal(new URL(projects).hostname,'127.0.0.1');
  const id=5237,base=projects+'/'+id,url=base+'/memory',q=s=>page.locator(s);
  const row={id,title:'推荐卡排序版本复查',state:'开发中',cat:'广告体验',priority:'P1 高',owner:'',
    created:'2026-12-14',updated:'2026-12-15',logs:[]};
  await query({revision:(await query()).revision,changes:[{c:'demands',k:String(id),v:row}]});
  const start=(await query()).revision;
  const peer=await page.context().newPage(),checks=[],errors=[],changes=[];
  const seen=(e,re)=>e.filter({hasText:re}).first().waitFor();
  let hold;
  try{
    for(const p of [page,peer]){
      p.setDefaultTimeout(6000);
      p.on('pageerror',e=>{console.error(e.stack);errors.push(e.message);});
    }
    await peer.route('**/*',r=>new URL(r.request().url()).origin===new URL(url).origin?r.continue():r.abort());
    await peer.addInitScript(()=>{BroadcastChannel.prototype.postMessage=()=>{};});
    page.on('request',r=>{
      const u=new URL(r.url());
      if(r.method()==='POST')changes.push(u.pathname);
      if(u.searchParams.get('view')==='versions'){
        assert.equal(r.method(),'GET');
        assert.doesNotMatch(decodeURIComponent(u.search),/决定|复算|延迟/);
        checks.push(u);
      }
    });
    const first='今天决定等回传对账',second='先核对首个完整日',third='新口径已完成复算';
    const post=async(p,text)=>{
      const f=p.locator('.vm-form');
      await f.locator('textarea').fill(text);await f.locator('[type=submit]').click();
    };
    const withdraw=async value=>{
      const note=peer.locator('.vm-note').filter({hasText:value}).first();
      await note.locator('[data-memory=withdraw]').click();
      await peer.locator('.vm-dialog[open] [type=submit]').click();
      await note.waitFor({state:'hidden'});
    };
    const add=async text=>{await post(peer,text);await seen(peer.locator('.vm-note'),text);};
    await peer.goto(url);await add(first);
    await page.goto(url);
    const answer=q('.vm-answer'),box=q('.vm-form textarea'),retry=q('.vm-retry');
    await post(page,'最新决定有哪些？');await seen(answer,first);
    await box.fill('未发送的补充');
    await withdraw(first);await seen(answer,first);
    await answer.locator('[data-memory=draft]').click();
    await seen(retry,/更正、撤回/);assert.equal(checks.length,1);
    assert.equal(await q('.vw-editor').count(),0);
    assert.equal(await box.inputValue(),'未发送的补充');
    await page.screenshot({path:join(out,'versions-note.png')});
    await retry.locator('[data-memory=recheck]').click();
    await seen(answer,/没有找到对应的决定/);
    assert.equal(await box.inputValue(),'未发送的补充');
    await add(second);
    await q('.v-heading [data-agent-chat]').click();
    const chat=q('#project-inbox[open]'),last=chat.locator('.pc-assistant').last();
    await chat.locator('.pc-compose textarea').fill('整理项目简报');
    await chat.locator('.pc-compose [type=submit]').click();
    await seen(last,second);
    const old=peer.locator('.vm-note').filter({hasText:second});
    await old.locator('[data-memory=correct]').click();
    await peer.locator('.vm-dialog[open] textarea').fill(third);
    await peer.locator('.vm-dialog[open] [type=submit]').click();
    await seen(peer.locator('.vm-note'),third);
    await last.locator('[data-pc-write]').click();
    await seen(last,/原答复已收起/);
    assert.equal(checks.length,2);
    assert.doesNotMatch(await chat.innerText(),new RegExp(second));
    await last.locator('[data-pc-check]').click();await seen(last,third);
    await chat.locator('[data-dismiss]').click();
    await q('.v-tabs [href$="/history"]').click();
    await seen(q('.vs-entry'),third);
    await withdraw(third);
    await q('[data-vs=draft]').click();
    await q('.vs-entry').filter({hasText:third}).waitFor({state:'hidden'});
    assert.equal(checks.length,3);
    assert.equal(await q('.vw-editor').count(),0);
    await add('已完成点击延迟核对');
    await add('今天决定保留实验策略');
    await q('.v-tabs [href$="/memory"]').click();
    await q('[data-memory=summary]').click();
    await seen(answer,/保留实验策略.*点击延迟/s);
    // A late successful reply cannot force navigation after closing a local answer.
    const route=/\/api\/project-memory\?.*view=versions/;
    await page.route(route,async r=>{await new Promise(resolve=>{hold=resolve;});await r.continue();},{times:1});
    const pending=page.waitForRequest(route);
    await answer.locator('[data-memory=draft]').click();await pending;
    await answer.locator('[data-memory=dismiss]').click();
    const finish=page.waitForResponse(route);
    hold();hold=null;await finish;
    await q('[data-memory=summary]').click();
    await seen(answer,/保留实验策略/);
    await answer.locator('[data-memory=draft]').click();
    await q('.vw-editor textarea').waitFor();
    const body=await q('.vw-editor textarea').inputValue();
    assert.match(body,/保留实验策略.*点击延迟/s);
    assert.doesNotMatch(body,/今天决定等回传对账|新口径已完成复算/);
    assert.equal(checks.length,5);
    assert.equal(checks.at(-1).searchParams.get('threads').split(',').length,2);
    assert.equal((await query()).revision,start);
    const feedback={id:'qa-version-feedback',demandId:id,text:'上周遗留事项',meeting:'',meetingDate:'2026-12-14',owner:'',
      dueDate:'2026-12-16',createdAt:'2026-12-14T09:00:00.000Z',status:'待跟进',updates:[]};
    const change=async(day,status,text)=>{
      const v={...feedback,status,text,updatedAt:'2026-12-'+day+'T09:00:00.000Z'};
      await query({revision:(await query()).revision,changes:[{c:'feedback',k:v.id,v}]});
    };
    await change(15,'待跟进','上周遗留事项');
    await page.goto(url);await page.reload();
    await post(page,'所有待办');await seen(answer,/上周遗留事项/);
    await change(16,'已处理','上周遗留事项');
    await box.fill('这段话还没发出去');
    await answer.locator('[data-memory=draft]').click();
    await seen(retry,/跟进已更新/);
    await retry.locator('[data-memory=reread]').click();
    await seen(answer,/还没有排期提醒或未完成跟进/);
    assert.equal(await box.inputValue(),'这段话还没发出去');
    await change(17,'跟进中','去核对数据口径');
    await page.reload();
    await q('.v-heading [data-agent-chat]').click();
    await chat.locator('.pc-compose textarea').fill('查看所有待办');
    await chat.locator('.pc-compose [type=submit]').click();await seen(last,/去核对数据口径/);
    await chat.locator('.pc-compose textarea').fill('保留还没发出的对话');
    await change(18,'跟进中','已经拿到初步结果');
    await last.locator('[data-pc-write]').click();await seen(last,/刷新项目并重查/);
    await last.locator('[data-pc-check]').click();await seen(last,/已经拿到初步结果/);
    assert.doesNotMatch(await last.innerText(),/去核对数据口径/);
    assert.equal(await chat.locator('.pc-compose textarea').inputValue(),'保留还没发出的对话');
    await chat.locator('[data-dismiss]').click();
    await q('.v-tabs [href$="/history"]').click();
    await seen(q('.vs-entry'),/已经拿到初步结果/);
    await q('.vs-filters input').fill('已经');
    await seen(q('.vs-info'),/^1 条/);
    await change(19,'跟进中','已经按新版口径复算');
    await q('[data-vs=draft]').click();
    await seen(q('[data-vs=reload]'),/刷新项目/);
    await q('[data-vs=reload]').click();
    await seen(q('.vs-entry'),/已经按新版口径复算/);
    assert.equal(await q('.vs-filters input').inputValue(),'已经');
    assert.equal((await query()).revision,start+5);
    assert.equal(await q('.vw-editor').count(),0);
    assert.deepEqual(changes.filter(p=>p!=='/api/activity'),[]);
    assert.deepEqual(errors,[]);
  }finally{
    hold?.();await peer.close();
  }
  console.log('PASS no-broadcast withdrawals and corrections across three draft entries, slow responses, one metadata GET, changed follow-up recheck and draft retention');
};

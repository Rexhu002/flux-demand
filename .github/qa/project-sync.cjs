const assert=require('node:assert/strict');
const {join}=require('node:path');
// Two windows of the same user. No messaging service and no external calls.
module.exports=async function sync(page,projects,out,query){
  const id=query?5059:1001,uri=projects+'/'+id;
  const peer=await page.context().newPage();
  peer.setDefaultTimeout(5500);
  const origin=new URL(projects).origin,seen=(e,pattern)=>e.filter({hasText:pattern}).first().waitFor({timeout:2700});
  const errors=[],traffic=[];
  const tracked=()=>traffic.filter(r=>r.p==='reader'&&r.url.pathname==='/api/project-memory');
  const flush=tab=>tab.evaluate(()=>new Promise(done=>setTimeout(done,280)));
  const capture=async(tab,text)=>{
    const form=tab.locator('.vm-form');
    await form.locator('textarea').fill(text);
    await form.locator('[type=submit]').click();
    await seen(tab.locator('.vm-output'),new RegExp(text));
  };
  const shot=async name=>page.screenshot({path:join(out,'sync-'+(query?'sqlite':'demo')+'-'+name+'.png')});
  try{
    if(query){
      const row={id,title:'两处打开的项目',cat:'广告体验',state:'实验中',owner:'',priority:'P1 高',
        created:'2026-12-01',updated:'2026-12-05',sidStart:'2026-12-03',placements:['feed'],sid:'sample',logs:[],
        projectDocs:[{id:'plan',title:'评审会议',version:1,kind:'会议纪要',body:'待验证：素材覆盖会影响实验读数',
          updated:'2026-12-14T05:00:00Z'}],
        reportReferences:[{id:'sync-qa',segment:1,date:'2026-12-15',at:'2026-12-15T13:00:00.000Z',source:'workspace',
          method:'ordinary',places:['feed'],week:true,meeting:false,owner:'',action:'',review:'',result:'',lines:['测试数据']}]};
      await query({revision:(await query()).revision,changes:[{c:'demands',k:String(id),v:row}]});
    }
    for(const p of [peer,page]){
      p.on('pageerror',e=>{errors.push(e.message);console.error(e.stack);});
      p.on('request',r=>{const url=new URL(r.url());if(url.pathname.startsWith('/api/'))traffic.push({p:p===page?'reader':'writer',url,method:r.method()});});
    }
    await peer.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    await peer.addInitScript(()=>{
      const send=BroadcastChannel.prototype.postMessage;
      window.sentMemory=[];
      BroadcastChannel.prototype.postMessage=function(payload){
        if(this.name.startsWith('flowdesk.memory.'))window.sentMemory.push(payload);
        return send.call(this,payload);
      };
    });
    await page.goto(projects);
    await page.locator('.v-list [aria-label="搜索项目"]').fill('AD-'+id);
    const badge=page.locator('[data-memory-row="'+id+'"]');
    await badge.waitFor({state:'attached'});
    await peer.goto(uri+'/memory');
    await capture(peer,'目前卡在分区建表');
    await seen(badge,/阻塞 1.*分区建表/);
    const link=page.locator('[data-v-record="'+id+'"] a');
    await seen(link,/阻塞记录/);
    await shot('directory');
    const writer=peer.locator('.vm-list .vm-note').first();
    await seen(writer,/分区建表/);
    const ref=uri+'/memory/'+await writer.getAttribute('data-record')+'/v1';
    assert.equal(await link.evaluate(a=>a.href),ref);
    await page.goto(ref);
    const current=page.locator('.vm-list .vm-note').first(),draft=page.locator('.vm-form textarea');
    await seen(current,/分区建表/);
    await draft.fill('我正在写，不能被替换');
    const control=peer.locator('.vm-dialog[open]');
    const change=async(op,text)=>{
      await writer.locator('[data-memory='+op+']').click();
      if(text)await control.locator('textarea').first().fill(text);
      await control.locator('[type=submit]').click();
      await control.waitFor({state:'hidden'});
    };
    await change('correct','目前卡在指标确认');
    await seen(page.locator('.vm-edition'),/只读.*v2/);
    await seen(current,/分区建表/);
    assert.equal(await draft.inputValue(),'我正在写，不能被替换');
    assert.equal(await current.locator('[data-memory=correct]').count(),0);
    await seen(writer,/指标确认/);
    await change('withdraw');
    await seen(page.locator('.vm-edition'),/已撤回.*v3/);
    assert.equal(await draft.inputValue(),'我正在写，不能被替换');
    await shot('pinned');
    await page.locator('.vm-subline [data-memory=notes]').click();
    await seen(page.locator('.vm-list'),/策略 C|写下第一条/);
    assert.doesNotMatch(await page.locator('.vm-list').innerText(),/指标确认|分区建表/);
    await page.goto(uri+'/history');
    await capture(peer,'今天决定延后评审');
    await seen(page.locator('.vs-list'),/延后评审/);
    if(query){
      const published=await peer.evaluate(()=>window.sentMemory);
      assert.deepEqual(published,[id,id,id,id],'transport is limited to the project id');
      await page.goto(uri+'/docs/plan');
      const box=page.locator('.ve-doc');
      await box.locator('summary').first().click();
      await box.locator('[data-ve=save]:enabled').first().waitFor();
      await peer.goto(uri+'/docs/plan');
      const other=peer.locator('.ve-doc');
      await other.locator('summary').first().click();
      await other.locator('[data-ve=save]:enabled').first().click();
      await seen(box,/已收录/);
      await box.locator('summary').first().click();
      const before=tracked().length;
      await peer.goto(uri+'/memory');await seen(writer,/素材覆盖/);
      await change('withdraw');await flush(page);
      assert.equal(tracked().length,before,'a collapsed extractor does not read');
      await box.locator('summary').first().click();
      await box.locator('[data-ve=save]:enabled').first().waitFor();
      await page.goto(uri+'/follow');
      await page.locator('[data-vp-id]').first().waitFor({state:'attached'});
      await capture(peer,'我怀疑实验效果受节日影响');
      await seen(page.locator('.vp-slot'),/用此引用复核/);
      await seen(writer,/节日影响/);
      await change('withdraw');
      await page.locator('.vp-slot').first().waitFor({state:'hidden',timeout:2500});
      await page.goto(uri+'/memory');
      await seen(current,/延后评审/);await flush(page);
      const loaded=tracked().length;
      const ping=async(kind,count)=>page.evaluate(({kind,count,id})=>{
        const key=ProjectSpace.userKey();
        for(let i=0;i<count;i++)document.dispatchEvent(new CustomEvent('project-memory-changed',
          {detail:{key:kind==='company'?key+'-other':key,id:kind==='project'?id+1:id,remote:true}}));
      },{kind,count,id});
      await ping('company',1);await ping('project',1);await flush(page);
      assert.equal(tracked().length,loaded);
      await ping('same',12);await flush(page);
      assert.equal(tracked().length,loaded+1,'burst of 12 signals is coalesced');
      await page.evaluate(()=>{Object.defineProperty(document,'hidden',{configurable:true,value:true});document.dispatchEvent(new Event('visibilitychange'));});
      await capture(peer,'今天决定排查两天');await flush(page);
      assert.equal(tracked().length,loaded+1);
      await page.evaluate(()=>{delete document.hidden;document.dispatchEvent(new Event('visibilitychange'));});
      await seen(current,/决定排查两天/);
      assert.equal(tracked().length,loaded+2);
      assert.equal(tracked().filter(r=>r.method!=='GET').length,0);
    }else assert.deepEqual(tracked(),[]);
    await page.goto(uri);
    await capture(peer,'今天决定改用旧素材校验');
    await seen(writer,/旧素材/);
    const box=page.locator('.vm-form textarea');
    await box.fill('最近做了哪些决定？');
    await page.locator('.vm-form button').click();
    const response=page.locator('.vm-output'),dialog=page.locator('#project-inbox[open]');
    await seen(response,/旧素材/);
    await page.locator('.v-heading [data-agent-chat]').click();
    await dialog.locator('[data-talk=decisions]').click();
    const reply=dialog.locator('.pc-assistant').last();
    await seen(reply,/旧素材/);
    const unfinished=dialog.locator('.pc-compose textarea');
    await unfinished.fill('还没有发出的问题');
    await change('correct','今天决定改用新版位校验');
    await seen(reply,/按原问题重查/);
    assert.doesNotMatch(await reply.innerText(),/旧素材/);
    assert.equal(await reply.locator('[data-pc-write]').count(),0);
    assert.equal(await unfinished.inputValue(),'还没有发出的问题');
    await shot('stale');
    await reply.locator('[data-pc-check]').click();
    await seen(reply,/新版位校验/);
    assert.equal(await unfinished.inputValue(),'还没有发出的问题');
    await dialog.locator('[data-dismiss]').click();
    await seen(response,/按原问题重查/);
    await response.locator('[data-memory=recheck]').click();
    await seen(response,/新版位校验/);
    assert.doesNotMatch(await response.innerText(),/旧素材/);
    assert.equal(traffic.filter(c=>c.p==='reader'&&c.method==='POST'&&/assistant|agent|project-memory/.test(c.url.pathname)).length,0);
    assert.deepEqual(errors,[]);
    console.log('PASS '+(query?'SQLite':'demo')+' two tabs, directory, correction, withdrawal, stale citation, retained editor, history and bounded refresh');
  }finally{await peer.close();}
};

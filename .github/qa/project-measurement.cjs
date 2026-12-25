const {join}=require('node:path');
const assert=require('node:assert/strict');
// In the native harness the row and its permission checks live in SQLite.
// Only the stored experiment summary is mocked. No external source is run.
module.exports=async function measurement(page,projects,out,query){
  const id=query?5449:1001,mode=query?'sqlite':'demo',q=s=>page.locator(s),issues=[],writes=[],reads=[];
  let version='cfg1',spend=120,end='2020-11-20',status=200,revision=0,segment=1;
  if(query){
    const row={id,title:'推荐卡排序',owner:'',cat:'广告体验',priority:'P1 高',state:'实验中',
      placements:['feed'],sid:'sampleB',sidStart:'2020-11-19',expStart:'2020-11-20',expEnd:'2020-11-21',
      experimentArms:[{role:'control',name:'对照',sid:'sampleA',strategy:'原策略',share:40},
        {role:'treatment',name:'策略 B',sid:'sampleB',strategy:'调整',share:60}],
      created:'2020-11-19',updated:'2020-11-20',logs:[]};
    const change=v=>({c:'demands',k:String(v.id),v});
    revision=(await query({revision:(await query()).revision,changes:[change(row),change({...row,id:id+1,visibility:'private'})]})).revision;
    await page.route('**/api/experiment-data?*',async r=>{
      const req=r.request(),params=new URL(req.url()).searchParams;
      if(params.get('view')!=='summaries')return r.fallback();
      reads.push(params.get('ids'));
      if(status!==200)return r.fulfill({status,json:{error:'模拟内部错误文本'}});
      return r.fulfill({json:{enabled:true,runs:[{demand:id,segment,configVersion:version,aggregation:'source_group_sum',
        arms:[{id:'ctrl',name:'对照',role:'control',share:40},{id:'test',name:'策略 B',role:'treatment',share:60}],
        placements:[{placement:'feed',status:'ready'}],overview:{first:'2020-11-20',last:end,places:1,didPairs:[],
          pairs:[{split:true,control:'ctrl',treatment:'test',first:'2020-11-20',last:end,n:end==='2020-11-20'?1:2,
            a:{spend:100,impressions:200,clicks:10,deep:4},b:{spend,impressions:300,clicks:12,deep:5}}]}}]}});
    });
  }
  page.on('pageerror',e=>{issues.push(e.message);console.error(e.stack);});
  page.on('request',r=>{if(r.method()!=='GET'&&new URL(r.url()).pathname.startsWith('/api/'))writes.push(r.method()+' '+r.url());});
  await page.addInitScript(()=>{
    window.messages=[];
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async t=>{if(window.deny)throw Error();window.messages.push(t);}}});
  });
  const messages=()=>page.evaluate(()=>window.messages);
  await page.goto(projects+'/'+id);
  const dialog=q('.vm-share[open]'),entry=dialog.getByLabel('同步稿正文'),toggle=dialog.getByRole('checkbox'),
    copy=dialog.locator('[data-share=copy]'),notice=dialog.locator('.vs-info'),
    sample=dialog.locator('.vs-sample'),body=sample.locator('>p'),use=sample.locator('[data-vs-use]');
  const capture=async name=>{
    await q('#toast').waitFor({state:'hidden'});
    assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('body,dialog[open],.vm-share form,.vm-share footer,.vm-scroll,.vs-experiment')]
      .filter(e=>e.scrollWidth>e.clientWidth+2).map(e=>e.className)),[]);
    await page.screenshot({path:join(out,'measurement-'+mode+'-'+name+'.png')});
  };
  await q('.v-comparisons').first().waitFor();
  await q('[data-memory=sync]').click();await entry.waitFor();
  assert.equal(await toggle.isChecked(),false);
  const edited=await entry.inputValue()+'\n先复核完整日，再更新结论。';
  await entry.fill(edited);await toggle.check();await body.waitFor();
  const first=await body.textContent();
  assert.match(first,/配对覆盖未齐/);assert.match(first,/1\/2 天/);
  assert.doesNotMatch(first,/sampleA|sampleB|cfg1|http/);
  if(query){
    assert.match(first,/普通实验 · 原值变化/);assert.match(first,/\+20% · 计划估算 -20%/);
    end='2020-11-21';spend=150;
  }else{
    assert.match(first,/DID 相对净变化/);assert.match(first,/策略 B 对比 基线　0%/);assert.match(first,/策略 C 对比 基线　0%/);
    await page.evaluate(()=>{const r=rows.find(r=>r.id===1001);toggleDemoRefill(r,activeSegment(r));});
  }
  await capture('selection');
  await copy.click();await use.waitFor();
  assert.equal(await copy.isEnabled(),false);assert.equal(await entry.inputValue(),edited);assert.deepEqual(await messages(),[]);
  const newest=await body.textContent();
  assert.match(newest,/2\/2 天/);assert.doesNotMatch(newest,/覆盖未齐/);
  assert.match(await sample.locator('.vs-changes').innerText(),/配对覆盖有变化/);
  if(!query){
    assert.match(await sample.locator('.vs-changes').innerText(),/0% → -50\.03%/);
    assert.equal(await body.locator('.exp-delta-down').innerText(),'-50.03%');
  }
  if(query)assert.match(newest,/\+50% · 计划估算 0%/);
  else assert.match(newest,/策略 B 对比 基线　-50\.03%/);
  await sample.locator('summary').click();assert.equal(await sample.locator('details p').textContent(),first);
  await sample.locator('summary').scrollIntoViewIfNeeded();await capture('compare');
  await use.click();assert.equal(await body.textContent(),newest);
  await copy.click();await notice.filter({hasText:'已复制'}).waitFor();
  const exact=edited+'\n\n'+newest;
  assert.deepEqual(await messages(),[exact]);
  if(query){
    version='cfg2';
    await copy.click();await use.waitFor();
    assert.match(await sample.locator('.vs-changes').innerText(),/口径已变化/);
    assert.doesNotMatch(await sample.locator('.vs-changes').innerText(),/→/);
    assert.deepEqual(await messages(),[exact]);await use.click();
    status=503;
    await copy.click();await sample.filter({hasText:'已暂停复制'}).waitFor();
    assert.doesNotMatch(await dialog.innerText(),/内部错误/);
    assert.equal(await copy.isEnabled(),false);
    status=403;await sample.locator('[data-vs-retry]').click();
    await sample.filter({hasText:'可单独复制文字'}).waitFor();
    assert.equal(await toggle.isChecked(),false);
    assert.equal(await body.count(),0);assert.equal(await entry.inputValue(),edited);
    status=200;segment=2;await toggle.click();
    await sample.filter({hasText:'暂无可比较'}).waitFor();
    assert.equal(await toggle.isChecked(),false);
    segment=1;await toggle.check();await body.waitFor();
  }
  await page.setViewportSize({width:375,height:740});
  await page.evaluate(()=>{window.deny=true;});
  await copy.click();await notice.filter({hasText:'请手动复制'}).waitFor();
  const manual=dialog.getByLabel('已核对的完整同步稿');
  assert.equal(await manual.inputValue(),exact);assert.equal(await manual.evaluate(e=>e.value.length===e.selectionEnd-e.selectionStart),true);
  await dialog.locator('[data-share=back]').click();await entry.waitFor();
  await toggle.scrollIntoViewIfNeeded();await capture('mobile');
  // The data can also change during the last permission check. Simulate a
  // burst from another tab at this precise point, without waiting on a poll.
  await page.evaluate(id=>{
    window.counters={team:0};
    const read=ProjectWriter.readSnapshot;
    ProjectWriter.readSnapshot=(r,opts)=>{
      if(opts?.forUpdate)window.counters.team++;
      return read(r,opts);
    };
    const check=ProjectContext.verifyUpdate;
    ProjectContext.verifyUpdate=async(...args)=>{
      ProjectContext.verifyUpdate=check;
      const valid=await check(...args);
      return new Promise(resolve=>{window.resumeCopy=()=>resolve(valid);});
    };
    const r=rows.find(r=>r.id===id),segment=activeSegment(r).number;
    window.dataEvent=(override={})=>document.dispatchEvent(new CustomEvent('experiment-data-refresh',{
      detail:{reason:'auto',company:companyId,demandId:String(id),segment,...override}}));
    window.dataEvent({company:'different'});window.dataEvent({demandId:'90876'});window.dataEvent({segment:segment+1});
    window.deny=false;
  },id);
  await copy.click();await page.waitForFunction(()=>!!window.resumeCopy);
  if(query)spend=85;
  await page.evaluate(id=>{
    if(demoMode){const r=rows.find(r=>r.id===id);toggleDemoRefill(r,activeSegment(r));}
    for(let i=0;i<12;i++)window.dataEvent();
    window.resumeCopy();
  },id);
  await use.waitFor();
  assert.deepEqual(await messages(),[exact]);
  assert.equal(await page.evaluate(()=>window.counters.team),2);
  assert.equal(await entry.inputValue(),edited);
  assert.match(await body.textContent(),query?/-15%/:/覆盖未齐/);
  await toggle.uncheck();await page.evaluate(()=>{window.deny=false;});
  await copy.click();await notice.filter({hasText:'已复制'}).waitFor();
  assert.deepEqual(await messages(),[exact,edited]);
  await dialog.locator('[data-share=close]').click();
  if(query){
    assert.ok(reads.length>=6);assert.equal(reads.every(value=>value===String(id)),true);
    assert.equal((await query()).revision,revision);
    await page.goto(projects+'/'+(id+1));await q('.vm-form').waitFor();
    assert.equal(await q('[data-memory=sync]').count(),0);
    assert.equal(reads.includes(String(id+1)),false);
  }
  assert.deepEqual(writes,[]);assert.deepEqual(issues,[]);
  console.log('PASS '+mode+' opt-in observations, late paired coverage, explicit latest review, clipboard parity and coalesced event during a pending copy');
};

// Exercise the actual self-hosted API and signed-in UI on a disposable,
// loopback-only instance. No fixture records are inserted directly into SQL.
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {existsSync}=require('node:fs');
const {mkdtemp,mkdir,rm}=require('node:fs/promises');
const {join,resolve}=require('node:path');
const {tmpdir}=require('node:os');
const {chromium}=require('playwright-core');

async function seed({owner,app,url,stress}){
  const {experiment}=await import('../../tests/review-fixture.mjs');
  const {projectClient}=await import('../../adapters/project/client.mjs');
  const now=Date.now(),at=new Date(now).toISOString();
  const day=i=>new Date(now+28800000+(i-8)*86400000).toISOString().slice(0,10);
  const row=JSON.parse(JSON.stringify(experiment({places:['推荐卡']})).replace(/2025-01-0([1-8])/g,(_,i)=>day(+i)));
  row.title='推荐卡排序 · 留资质量';
  row.experimentArms[1].name=stress?'新用户留资质量优化实验组计划 B29':'策略 B';
  for(const d of row.sidDaily){
    const control=d.sid===row.experimentArms[0].sid;
    d.spend=control?520:572;
    d.deep=control?10:20;
  }
  const plan={id:'rollout-1-1',kind:'rollout',demandId:1,segment:1,date:'',target:null,history:[],
    guard:{metric:'valid_cpa',direction:'up',threshold:10,days:2},createdAt:at,updatedAt:at,configuredAt:at};
  await owner('/api/workspace',{revision:0,changes:[{c:'demands',k:'1',v:row},{c:'assistantItems',k:plan.id,v:plan}]});
  await owner('/api/agent/v1/connectors',{connector:app.id,enabled:true,generation:''});
  const client=projectClient({...app,url}),ctx=await client.context('1'),e=ctx.experiment;
  const values=(x,y)=>({'arm-1':x,'arm-2':y});
  const shared={schemaVersion:1,configVersion:e.configVersion,demandId:'1',segment:e.segment,generatedAt:at,
    question:{id:'acquisition',label:'获客质量'},skill:{id:'quality',version:'1'},
    scope:{...e.ordinary,placements:e.placements,armIds:e.arms.map(a=>a.id),aggregation:'pooled_weighted'},
    provenance:{provider:'demo',jobRef:'test-run',coverage:'complete',dataThrough:day(7)},
    qualityChecks:[{key:'dedup',label:'未清除的重复线索',unit:'条',value:0,status:'ok'}],
    limitations:[],inferences:[],recommendations:[]};
  const ordinary=await client.analysis(ctx,{...shared,analysisId:'ordinary',
    leadDays:[5,6,7].map(n=>({date:day(n),groups:values({spend:520,deep:10,valid:8},{spend:572,deep:20,valid:8}),
      unlinked:0,duplicates:0,conflicts:0})),
    facts:[{key:'cpa',label:'普通 CPA',unit:'元',values:values(52,28.6)},
      {key:'valid-cpa',label:'有效 CPA',unit:'元',values:values(65,71.5)},
      {key:'valid-rate',label:'线索有效率',unit:'%',values:values(80,40)},
      ...(stress?[{key:'total',label:'推荐卡排序新增用户跨日留资转化消耗',unit:'元',values:values(123456789.123456,987654321.654321)}]:[])]});
  // A newer DID attempt intentionally has the very same skill and question.
  const did=await client.analysis(ctx,{...shared,analysisId:'did',
    scope:{...shared.scope,did:{startDate:day(1),baselineEnd:day(3),intervention:day(4),
      coveredDates:[day(1),day(2),day(3)],excludedDates:[]}},
    facts:[{key:'rate',label:'有效率',unit:'%',basis:'daily_mean',before:values(20,21),values:values(24,22)}]});
  const {items}=await owner('/api/agent/v1/analysis-results?view=questions&demandId=1');
  assert.equal(items.length,2);
  const key=r=>items.find(x=>x.latestAttempt.id===r.id).key;
  assert.notEqual(key(ordinary),key(did));
  return {ordinary:key(ordinary),did:key(did),day};
}

async function verify(url,password,keys,stress){
  const out=resolve(process.argv[2]||'outputs/qa/inspections');
  await mkdir(out,{recursive:true});
  const executablePath=[process.env.CHROME_BIN,'/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'].find(p=>p&&existsSync(p));
  const browser=await chromium.launch({headless:true,executablePath});
  const page=await browser.newPage({httpCredentials:{username:'owner',password},locale:'zh-CN',timezoneId:'Asia/Shanghai'});
  const errors=[],writes=[];
  page.setDefaultTimeout(10000);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    const request=route.request(),u=new URL(request.url());
    if(u.origin!==url)return route.abort();
    if(request.method()!=='GET'&&/^\/api\/(agent|project-memory|workspace|experiment-data)/.test(u.pathname))writes.push(u.pathname);
    return route.continue();
  });
  const save=async(node,name)=>{
    await node.screenshot({path:join(out,name+'.png'),animations:'disabled'});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),'unexpected page overflow: '+name);
    assert.deepEqual(errors,[]);
  };
  const slot=page.locator('[data-vb-slot]'),choose=key=>slot.locator('[data-vb-question="'+key+'"]');
  const today=page.locator('[data-vt-row="1"]');
  async function inspectStops(region,scale,width=320,headerOnly=false){
    const size=page.viewportSize();
    const old=await page.evaluate(()=>document.documentElement.style.fontSize);
    async function traverse(dir){
      const seen=new Set(),positions=[];
      const bar=region.locator('xpath=following-sibling::*[1][@data-vb-scroll-hint]');
      const next=bar.locator('[data-vb-scroll-step="'+dir+'"]');
      for(let i=0;i<16;i++){
        const stop=await region.evaluate(async (el,headerOnly)=>{
          await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
          const box=el.getBoundingClientRect();
          // A user must see the entire value at one stop, without stitching digits together.
          const cells=[...el.querySelectorAll(headerOnly?'thead th':'th,td')].map(cell=>{
            const range=document.createRange(),nodes=document.createTreeWalker(cell,NodeFilter.SHOW_TEXT);
            const rects=[];
            // A block-level unit label can be wider than the text a reader actually sees.
            for(let node=nodes.nextNode();node;node=nodes.nextNode()){
              if(!node.data.trim())continue;
              range.selectNodeContents(node);
              rects.push(...[...range.getClientRects()].filter(r=>r.width));
            }
            const visible=rects.length>0&&rects.every(r=>r.left>=box.left-0.5&&r.right<=box.right+0.5&&
              [r.left+1,r.right-1].every(x=>cell.contains(document.elementFromPoint(x,(r.top+r.bottom)/2))));
            return {text:cell.innerText,visible};
          });
          return {cells,x:el.scrollLeft,last:el.scrollLeft+el.clientWidth>=el.scrollWidth-1};
        },headerOnly);
        assert.ok(stop.cells.length>0);
        positions.push(stop.x);
        stop.cells.forEach(({visible},index)=>{if(visible)seen.add(index);});
        if(dir>0?stop.last:stop.x<=1){
          const missed=stop.cells.filter((_,index)=>!seen.has(index)).map(cell=>cell.text);
          assert.deepEqual(missed,[],width+'px '+scale+'% clipped at every arrow stop ('+positions+'): '+missed);
          return;
        }
        await next.click();
      }
      assert.fail('arrow did not reach the edge');
    }
    await page.setViewportSize({width,height:headerOnly?960:700});
    await page.emulateMedia({reducedMotion:'reduce'});
    try{
      await page.evaluate(v=>{document.documentElement.style.fontSize=v+'%';},scale);
      await region.evaluate(el=>{el.scrollLeft=0;el.scrollIntoView({block:'center',behavior:'instant'});});
      await traverse(1);
      await traverse(-1);
    }finally{
      await page.evaluate(v=>{document.documentElement.style.fontSize=v;},old);
      await page.emulateMedia({reducedMotion:null});
      await page.setViewportSize(size);
    }
  }
  async function inspectEdge(name){
    for(const region of await slot.locator('.vb-scroll:visible').all()){
      const visible=await region.evaluate(el=>{
        el.scrollLeft=el.scrollWidth;
        const box=el.getBoundingClientRect();
        return [...el.querySelectorAll('tbody td:last-child')].every(td=>{
          const cell=td.getBoundingClientRect();
          return cell.right<=box.right+1&&cell.left>=box.left-1;
        });
      });
      assert.ok(visible,'last column not reachable in '+name);
    }
    await save(slot,name+'-390-right');
  }
  try{
    if(stress){
      await page.setViewportSize({width:320,height:960});
      await page.goto(url+'/?edition=v2#projects');
      await today.getByRole('link',{name:/核对数据/}).click();
      await slot.locator('[data-vb=record]').click();
      const modal=page.locator('dialog.va-note[open]');
      await modal.locator('summary').filter({hasText:'核对本次分析'}).click();
      const table=modal.locator('[aria-label^="各组指标"]');
      await table.waitFor();
      assert.match(await table.innerText(),/B29/);
      for(const w of [320,324])await inspectStops(table,100,w,true);
      await page.keyboard.press('Escape');await modal.waitFor({state:'hidden'});
      assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
      console.log('PASS 320/324px · 在记录决定时核对同列的长表头和金额');
      return;
    }
    for(const width of [1360,390]){
      await page.setViewportSize({width,height:width>400?900:844});
      await page.goto(url+'/?edition=v2#projects');
      await today.getByText(/普通 CPA 与有效 CPA 方向相反/).first().waitFor();
      await save(page.locator('[data-vt]'),'today-'+width);
      await today.getByRole('link',{name:/核对数据/}).click();
      await slot.getByText(/普通 CPA 与有效 CPA 方向相反/).first().waitFor();
      assert.match(await slot.innerText(),/第 2 题 \/ 共 2 题/);
      assert.equal(await slot.locator('[data-vb-question]').count(),0);
      assert.equal(await slot.locator('.vb-did').count(),0);
      assert.match(await slot.locator('[aria-label="各实验组对照变化"]').innerText(),/-45\.00%/);
      await slot.locator('[data-vb=all-questions]').click();
      // All questions starts with the most recent receipt, here the newer DID.
      assert.equal(await choose(keys.did).getAttribute('aria-pressed'),'true');
      await choose(keys.ordinary).click();
      assert.equal(await choose(keys.ordinary).getAttribute('aria-pressed'),'true');
      assert.equal(await slot.locator('[data-vb-question]').count(),2);
      const comparison=slot.locator('[aria-label="各实验组对照变化"]');
      const ordinary=await comparison.innerText();
      for(const expected of ['-45.00%','+10.00%','-40.00 个百分点','连续越线'])assert.ok(ordinary.includes(expected),ordinary);
      const summary=slot.locator('summary').filter({hasText:'核对逐日依据'});
      await summary.click();
      const days=slot.locator('[aria-label="有效线索逐日依据"]');
      await days.waitFor();
      assert.equal(await days.locator('tbody tr').count(),3);
      assert.match(await days.innerText(),/520 \/ 10 \/ 8/);
      assert.match(await days.innerText(),/572 \/ 20 \/ 8/);
      await save(slot,'daily-'+width);
      if(width===390)for(const scale of [100,125]){
        await inspectStops(days,scale);
        await inspectStops(comparison,scale);
        console.log('PASS 320px '+scale+'% · 完整读到逐日与对比表各列');
      }
      if(width===390)await inspectEdge('daily');
      await choose(keys.did).click();
      await slot.locator('.vb-did').first().waitFor();
      const did=await slot.innerText(),table=slot.locator('.vb-did .vb-scroll');
      const rows=await table.locator('tbody tr').allInnerTexts();
      assert.equal(rows.length,2);
      assert.match(rows[0],/有效率[\s\S]*空转期[\s\S]*20%[\s\S]*21%/);
      assert.match(rows[1],/有效率[\s\S]*干预后[\s\S]*24%[\s\S]*22%/);
      assert.ok(await table.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'both DID arms should be visible together');
      for(const expected of ['DID 净变化','空转期','干预后','20%','21%','24%','22%',keys.day(1),keys.day(3),keys.day(5),keys.day(7)])assert.ok(did.includes(expected),did);
      assert.match(did,/[-−]3(?:\.0+)?\s*(?:%|个?百分点)/);
      assert.doesNotMatch(did,/核对逐日依据|连续越线|-45\.00%/);
      assert.equal(await choose(keys.did).getAttribute('aria-pressed'),'true');
      assert.notEqual(await choose(keys.did).innerText(),await choose(keys.ordinary).innerText());
      await save(slot,'did-'+width);

      await choose(keys.ordinary).click();
      await comparison.waitFor();
      assert.equal(await slot.locator('.vb-did').count(),0);
      assert.equal(await choose(keys.ordinary).getAttribute('aria-pressed'),'true');
      console.log('PASS '+width+'px · 今日工作台 → 同题普通实验 → 逐日依据 → 两期 DID → 普通实验');
    }
    assert.deepEqual(writes,[]);assert.deepEqual(errors,[]);
  }catch(e){
    console.log(errors,await page.locator('#project-space').innerText().catch(()=>''));
    await page.screenshot({path:join(out,'failure.png'),animations:'disabled'});
    throw e;
  }finally{await browser.close();}
}

async function run(stress){
  const data=await mkdtemp(join(tmpdir(),'flowdesk-local-')),password=randomUUID();
  const app={company:'default',id:'fixture',label:'模拟分析',token:randomUUID(),demandIds:['1'],actions:['project.context.read','analysis.submit']};
  const proc=spawn(process.execPath,['server/local.mjs'],{cwd:resolve(__dirname,'../..'),stdio:['ignore','pipe','inherit'],
    env:{DATA_DIR:data,HOST:'127.0.0.1',PORT:'0',FLOWDESK_OWNER_PASSWORD:password,FLOWDESK_AGENT_CONNECTORS:JSON.stringify([app])}});
  const closed=once(proc,'close');
  try{
    const [ready]=await once(proc.stdout,'data',{signal:AbortSignal.timeout(15000)});
    const url='http://'+String(ready).match(/127\.0\.0\.1:\d+/)[0];
    async function owner(path,body){
      const response=await fetch(url+path,{method:body?'POST':'GET',headers:{
        authorization:'Basic '+Buffer.from('owner:'+password).toString('base64'),'content-type':'application/json'},
        body:body?JSON.stringify(body):undefined,redirect:'error'});
      assert.ok(response.ok,path+' '+response.status);return response.json();
    }
    await verify(url,password,await seed({owner,app,url,stress}),stress);
    assert.equal((await owner('/api/workspace')).revision,1);
    console.log('PASS read-only inspection, no workspace or experiment write');
  }finally{
    if(proc.exitCode===null)proc.kill();
    await closed;
    await rm(data,{recursive:true,force:true});
  }
}
run(false).then(()=>run(true)).catch(error=>{console.error(error);process.exitCode=1;});

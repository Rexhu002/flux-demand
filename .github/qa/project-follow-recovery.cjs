// Browser back, lost acknowledgement and stale source after recording a follow-up. Disposable SQLite only.
'use strict';
const assert=require('node:assert/strict');
const {resolve,join}=require('node:path');
const root=process.env.FLOWDESK_QA_ROOT?resolve(process.env.FLOWDESK_QA_ROOT):resolve(__dirname,'../..');
// On macOS, End scrolls the dialog. Move the caret to the end of the text.
const textEnd=process.platform==='darwin'?'Meta+ArrowDown':'Control+End';
const {chromium}=require(require.resolve('playwright-core',{paths:[join(root,'.github/qa')]}));

async function exercise(page,{url,owner},mode){
  const q=s=>page.locator(s),modal=q('dialog.va-note[open]'),form=q('#feedback-form');
  const save=form.locator('[type=submit]').first(),text=form.locator('[name=text]'),due=form.locator('[name=dueDate]');
  const review=form.locator('[data-recheck-source]'),error=form.locator('[role=alert]');
  const snapshot=()=>owner('/api/workspace'),notes=async()=>(await owner('/api/project-memory?id=1001')).items;
  const inspect=()=>page.evaluate(()=>{
    const a=document.activeElement,d=document.querySelector('dialog[open]');
    function visible(el){
      if(!el||el===document.body||el===document.documentElement||el.closest('[inert]'))return false;
      const r=el.getBoundingClientRect();
      return !!r.width&&!!r.height&&el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    }
    return {control:a.tagName+' '+(a.name||a.id||a.getAttribute('aria-label')||''),visible:visible(a),modal:!!d?.contains(a),
      alert:visible(d?.querySelector('[role=alert]')),choice:a.dataset.sourceUse,field:a.matches('[name=text]'),
      inProject:!!a.closest('#project-space'),question:!!a.closest('[data-vb-slot]'),hash:location.hash};
  });
  const check=(ok,state)=>assert.ok(ok,mode+' '+JSON.stringify(state));
  let release,started,readHold=false,accepted=0;
  const gate=new Promise(r=>release=r),pending=new Promise(r=>started=r),submissions=[];
  const back=mode==='back',late=mode==='latekeep'||mode==='latereplace';
  const conflict=late||['keep','replace','move','lateheader'].includes(mode),lost=['lost','undo','truncated','gateway'].includes(mode);
  const waitForGate=async()=>assert.ok(await Promise.race([pending.then(()=>true),page.waitForTimeout(3000).then(()=>false)]));
  await page.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url());
    if(u.origin!==url)return route.abort();
    if(u.pathname==='/api/workspace'&&req.method()==='POST'){
      submissions.push({key:req.headers()['idempotency-key'],payload:req.postData()});
      if(submissions.length===1){
        if(back){started();await gate;}
        if(mode==='offline')return route.abort('internetdisconnected');
        if(lost){
          const reply=await route.fetch({maxRedirects:0});accepted=reply.status();await reply.dispose();
          if(mode==='truncated')return route.fulfill({status:200,contentType:'application/json',body:'{"revision":'});
          if(mode==='gateway')return route.fulfill({status:502,contentType:'text/plain',body:'Gateway timeout'});
          return route.abort('connectionclosed');
        }
      }
    }
    if(readHold&&u.pathname==='/api/project-memory'&&req.method()==='GET'){started();await gate;}
    return route.continue().catch(()=>{});
  });
  try{
    await page.goto(url+'/?edition=v2#projects');
    await q('[data-vt][aria-busy=false] .vt-range').waitFor();
    if(page.viewportSize().width===320)await page.addStyleTag({content:':root{font-size:20px!important}'});
    await q('[data-vt-act=tab-review]').press('Enter');
    await q('[data-vt-row="1001"] .vt-primary').press('Enter');
    await q('[data-vb-slot]').getByText('28.4%').first().waitFor();
    const origin=new URL(page.url()).hash;
    await q('[data-vb=record]').press('Enter');
    await modal.locator('[name=decision]').fill('保留当前策略。');
    await modal.locator('[name=action]').fill('等够三个完整日再看');
    await modal.locator('.va-watch').waitFor();
    await modal.locator('[type=submit]').press('Enter');
    await modal.getByText('已记入项目记忆').waitFor();
    const source=(await notes()).find(n=>n.kind==='action'),before=await snapshot();
    assert.ok(source?.analysisReceipt);assert.equal(before.records.feedback.length,0);
    await modal.locator('[data-va=follow]').press('Enter');
    const edited='用户写下的跟进',updated='新的手记内容';
    await text.fill(edited);await form.locator('[data-feedback-days="7"]').press('Enter');
    const date=await due.inputValue();assert.ok(date);
    if(conflict){
      await page.evaluate(async({id,updated})=>{
        const store=FlowMemoryStore.open(rows.find(r=>r.id===1001));
        await store.save({id,baseVersion:1,op:'correct',kind:'action',text:updated});
      },{id:source.id,updated});
      readHold=mode==='move'||mode==='lateheader';
    }
    await save.press('Enter');
    if(back){
      await waitForGate();await page.keyboard.press('Escape');
      const saving=await inspect();check(saving.visible&&saving.modal,saving);
      assert.match(await form.innerText(),/正在保存|保存中/);
      const close=q('#detail[open] .dhead [data-close]');
      if(await close.isVisible()&&await close.isEnabled())await close.click();
      await page.goBack({waitUntil:'commit'});await page.waitForURL(/#projects$/);
      assert.equal(submissions.length,1);assert.equal((await snapshot()).records.feedback.length,0);
      release();
    }else{
      if(conflict){
        if(mode==='lateheader'){
          await waitForGate();
          const close=q('#detail[open] .dhead [data-close]');
          const onClose=()=>close.evaluate(el=>document.activeElement===el);
          await text.press('Shift+Tab');
          for(let n=0;n<5&&!await onClose();n++)await page.keyboard.press('Shift+Tab');
          assert.ok(await onClose(),'close must be selected before releasing the read');
          readHold=false;release();
          await form.locator('[data-source-use=keep]').waitFor();await page.waitForTimeout(120);
          const target=await inspect();check(await onClose()&&target.visible,target);
          assert.equal(await text.inputValue(),edited);assert.equal(await due.inputValue(),date);
          assert.equal((await snapshot()).records.feedback.length,0);assert.equal(submissions.length,1);
          return;
        }
        if(readHold){
          await waitForGate();await text.press(textEnd);await text.press('!');
          readHold=false;release();
        }
        await form.locator('[data-source-use=keep]').waitFor();
        await page.waitForTimeout(100);
        let s=await inspect();check(s.modal&&s.visible&&(mode!=='move'||s.field),s);
        assert.ok(await save.isDisabled());assert.equal(await due.inputValue(),date);
        assert.equal(await text.inputValue(),edited+(mode==='move'?'!':''));
        const pick=mode==='replace'||mode==='latereplace'?'replace':'keep';
        for(let n=0;s.choice!==pick&&n<16;n++){
          await page.keyboard.press(mode==='move'?'Shift+Tab':'Tab');s=await inspect();
        }
        check(s.choice===pick&&s.visible,s);
        readHold=late;await page.keyboard.press('Enter');
        if(late){
          await waitForGate();await text.press(textEnd);await text.press('!');
          readHold=false;release();
          await form.locator('[data-recheck-source][aria-busy=true]').waitFor({state:'hidden'});
          await page.waitForTimeout(120);
          const typing=await inspect();check(typing.visible&&typing.field,typing);
          assert.equal(await text.inputValue(),edited+'!');assert.equal(await due.inputValue(),date);
          assert.equal((await snapshot()).records.feedback.length,0);assert.equal(submissions.length,1);
          return;
        }
        await review.waitFor({state:'hidden'});
      }else{
        await error.filter({hasText:/\S/}).waitFor();await page.waitForTimeout(100);
        const s=await inspect();check(s.modal&&s.visible&&s.alert,s);
        assert.doesNotMatch(await error.innerText(),/failed to fetch/i);
        if(lost){
          assert.equal(accepted,200);
          assert.doesNotMatch(await error.innerText(),/尚未保存|未写入|未保存/);
        }
        if(mode==='undo'){await text.fill(edited+'改');await text.fill(edited);}
      }
      assert.equal(submissions.length,1);assert.equal((await snapshot()).records.feedback.length,lost?1:0);
      assert.equal(await text.inputValue(),mode==='replace'?updated:edited+(mode==='move'?'!':''));
      assert.equal(await due.inputValue(),date);await save.press('Enter');
    }
    await form.waitFor({state:'hidden'});await page.waitForTimeout(550);
    const after=await snapshot();assert.equal(after.revision,before.revision+1);assert.equal(after.records.feedback.length,1);
    const item=after.records.feedback[0];assert.equal(item.demandId,1001);assert.equal(item.dueDate,date);
    assert.equal(item.text,mode==='replace'?updated:edited+(mode==='move'?'!':''));
    assert.deepEqual(item.sourceMemory,{id:source.id,version:conflict?2:1});
    assert.equal((await notes()).length,2);assert.equal(submissions.length,back?1:2);
    if(lost){assert.ok(submissions[0].key);assert.deepEqual(submissions[0],submissions[1]);}
    const settled=await inspect();
    check(settled.visible&&!settled.modal&&(back?settled.inProject:settled.question)&&settled.hash===(back?'#projects':origin),settled);
    await page.keyboard.press('Tab');await page.waitForTimeout(80);
    const tab=await inspect();check(tab.visible&&!tab.modal&&tab.inProject,tab);
  }finally{release();}
}

async function run(){
  const {rehearseProject}=await import(join(root,'adapters/project/check.mjs'));
  const browser=await chromium.launch(process.env.CHROME_BIN?{executablePath:process.env.CHROME_BIN}:{channel:'chrome'});
  const modes=process.argv.slice(2);
  try{
    const all=['back','offline','lost','undo','truncated','gateway','keep','replace','move','latekeep','latereplace','lateheader'];
    for(const mode of modes.length?modes:all){
      assert.ok(all.includes(mode));
      for(const width of [320,1360]){
        await rehearseProject(async args=>{
          const errors=[],page=await browser.newPage({httpCredentials:{username:'owner',password:args.password,origin:args.url},serviceWorkers:'block',
            viewport:{width,height:width===320?(mode==='move'||mode.startsWith('late')?480:640):860},timezoneId:'Asia/Shanghai',reducedMotion:'reduce'});
          page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));
          try{await exercise(page,args,mode);assert.deepEqual(errors,[]);}
          finally{await page.close();}
        });
        console.log('PASS keyboard follow-up recovery',mode,width);
      }
    }
  }finally{await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;});

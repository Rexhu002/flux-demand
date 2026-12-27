import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {appendFile,cp,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {exercise,run} from './project-rehearsal.mjs';

const base=resolve(import.meta.dirname,'..');
const api='/api/agent/v1/analysis-results?company=default&';
const questions=id=>api+'view=questions&demandId='+id;

test('UI-01 has two resolvable links and keeps previous results out of pending facts',async()=>{
  await run({base},async session=>{
    const {links,request,url}=session;
    assert.equal((await fetch(url)).status,401);
    const {items}=await request(questions('2304'));
    assert.deepEqual(items.map(q=>q.status),['needs_review','pending']);
    assert.deepEqual((await links()).map(l=>l.href),items.map(q=>url+'/?edition=v2#projects/2304/experiments/q-'+q.key));
    assert.ok((await request(questions('2303'))).items.every(q=>q.status==='ready'));
    const pending=items[1],old=pending.latestValidResult.id;
    assert.deepEqual(pending.latestAttempt.facts,[]);
    const history=(await request(api+'view=history&demandId=2304&receipt='+old)).items;
    assert.equal(history.length,1);
    assert.equal(history[0].currentAttempt,false);
    assert.deepEqual(history[0].facts[0].values,{'arm-1':312,'arm-2':315});
    await exercise(session);
    await session.action('off');
    await assert.rejects(session.action('data'),{code:'SOURCE_OFF'});
  });
});

test('the full directory independently proves 9 + 12 - 4 = 17 projects beyond the four-question brief',async()=>{
  await run({base,scale:true},async session=>{
    let review=0,wait=0,both=0;
    for(let n=2301;n<=2325;n++){
      const {items}=await session.request(questions(n));
      assert.equal(items.length,8);
      assert.ok(items.slice(0,4).every(q=>q.status==='ready'));
      const a=items[4].status==='needs_review',b=items[7].status==='pending';
      review+=Number(a);wait+=Number(b);both+=Number(a&&b);
    }
    assert.deepEqual([review,wait,both,review+wait-both],[9,12,4,17]);
    await exercise(session);
  });
});

test('a separate UI loads in a copy without its profile and shared runtime drift is refused',async t=>{
  const ui=await mkdtemp(join(tmpdir(),'前端 联调 '));
  t.after(()=>rm(ui,{recursive:true,force:true}));
  const dist=join(ui,'dist'),index=join(dist,'index.html'),focus=join(dist,'project-focus.js');
  await cp(join(base,'dist'),dist,{recursive:true,filter:path=>!path.endsWith('/server')&&!path.endsWith('/.openai')});
  const sample=(await readFile(index,'utf8')).replace('<html ','<html data-exercise="rehearsal" ');
  await writeFile(index,sample);
  await writeFile(join(dist,'workspace.md'),'unused-profile');
  await run({base,ui},async({url,password})=>{
    const headers={authorization:'Basic '+Buffer.from('owner:'+password).toString('base64')};
    const text=async path=>(await fetch(url+path,{headers})).text();
    assert.ok((await text('/')).includes('data-exercise="rehearsal"'));
    const profile=await text('/workspace.md');
    assert.ok(profile.includes('模拟联调空间')&&!profile.includes('unused-profile'));
  });
  await appendFile(focus,'\n// intentional test-only drift\n');
  await assert.rejects(run({base,ui},()=>assert.fail()),/共享文件存在差异.*project-focus.js/);
  assert.equal(await readFile(index,'utf8'),sample);
  assert.equal(await readFile(join(dist,'workspace.md'),'utf8'),'unused-profile');
});

test('the CLI refuses a captured password or an unknown minimum capability before startup',()=>{
  for(const args of [['--serve'],['--require','other']]){
    const r=spawnSync(process.execPath,['tools/project-rehearsal.mjs',...args],{cwd:base,encoding:'utf8'});
    assert.equal(r.status,1);
    assert.ok(r.stderr.includes(args[0]));
    assert.equal(r.stdout,'');
  }
});

// Repository-side release checks only. Do not ship Git fixtures in the application.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const generator=fileURLToPath(new URL('../.github/stable-manifest.mjs',import.meta.url));
const checker=fileURLToPath(new URL('../scripts/check-upstream.mjs',import.meta.url));
const name=sha=>'stable-'+sha.slice(0,12);

function history(t){
  const cwd=mkdtempSync(join(tmpdir(),'flowdesk-stable-'));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const run=(file,...args)=>execFileSync(file,args,{cwd,encoding:'utf8',stdio:'pipe'}).trim();
  const git=(...args)=>run('git','-c','user.name=Fixture','-c','user.email=fixture@example.test',
    '-c','commit.gpgsign=false','-c','tag.gpgsign=false',...args);
  const write=(path,data)=>writeFileSync(join(cwd,path),data);
  git('init','-q','-b','main');
  for(const path of ['.github','outputs','drizzle','scripts'])mkdirSync(join(cwd,path));
  const commit=(path,text=path)=>{
    write(path,text);git('add','--',path);git('commit','-qm','mock version');
    return git('rev-parse','HEAD');
  };
  const tested=commit('drizzle/initial.sql');
  write('.github/upgrade-from',tested+'\n');
  write('.github/stable-impact.json','{"breakingChanges":[]}');
  function generate(previous){
    const target=git('rev-parse','HEAD');
    write('BASELINE',target+'\n');
    run('tar','-czf','outputs/flowdesk.tar.gz','BASELINE');
    run(process.execPath,generator,...(previous?[previous]:[]));
    return JSON.parse(readFileSync(join(cwd,'stable.json'),'utf8'));
  }
  function compare(base,via){
    write('deployed.BASELINE',base);
    write('paths.txt','metrics.txt\nomitted.txt\n');
    return JSON.parse(run(process.execPath,checker,'--baseline','deployed.BASELINE','--patch-files','paths.txt',
      ...(via==='manifest'?['--manifest','stable.json']:['--mirror','.','--ref','HEAD'])));
  }
  return {cwd,git,write,tested,commit,generate,compare};
}

test('a skipped stable release compares exactly like a full mirror, separate from upgrade rehearsal',t=>{
  const {git,write,commit,tested,generate,compare}=history(t);
  const skipped=commit('metrics.txt','old');
  git('tag','-a',name(skipped),'-m','published');
  const middle=commit('临时.txt','before');
  git('tag',name(middle));
  const previous=commit('metrics.txt','mid');
  git('tag',name(previous));
  commit('scripts/release-files.mjs');
  commit('drizzle/not-shipped.sql');
  commit(' leading.txt');
  commit('drizzle/新增.sql');
  commit('.dockerignore','!drizzle/initial.sql\n!drizzle/新增.sql\n');
  write('临时.txt','after');git('add','临时.txt');
  const target=commit('metrics.txt','old');
  git('tag',name(target));
  const result=generate(previous);
  assert.equal(result.sha,target);assert.equal(result.previousStable,previous);
  assert.deepEqual(result.testedFrom,[tested]);
  assert.deepEqual(Object.keys(result.comparisons),[tested,previous,middle,skipped]);
  assert.deepEqual(result.changedFiles,result.comparisons[previous].changedFiles);
  for(const base of [tested,skipped,middle,previous,target]){
    const offline=compare(base,'manifest'),full=compare(base,'mirror');
    for(const key of ['baseline','upstream','behindBy','changedFiles','patchOverlap','filesComplete'])
      assert.deepEqual(offline[key],full[key],key);
    if(base!==target)assert.deepEqual(result.comparisons[base].newMigrations,['drizzle/新增.sql']);
  }
  // A cumulative union over the intervening releases would incorrectly flag metrics.txt.
  assert.deepEqual(compare(skipped,'manifest').patchOverlap,[]);
  assert.deepEqual(compare(middle,'manifest').patchOverlap,[]);
  assert.deepEqual(compare(previous,'manifest').patchOverlap,['metrics.txt']);
  assert.ok(result.comparisons[skipped].changedFiles.includes('临时.txt'));
});

test('only exact stable tags on the previous first-parent line qualify; the latest twelve extras win',t=>{
  const {git,commit,tested,generate}=history(t);
  git('tag',name(tested));
  const releases=Array.from({length:14},(_,i)=>{
    const id=commit('regular.txt',String(i));git('tag',name(id));return id;
  });
  git('switch','-qc','side');
  const branch=commit('side.txt');git('tag',name(branch));
  git('switch','-q','main');git('merge','--no-ff','-qm','merge side','side');
  const wrong=commit('wrong.txt');
  git('tag',name(wrong)+'-extra');git('tag','stable-000000000000');
  const previous=commit('previous.txt');
  const later=commit('newer.txt');git('tag',name(later));
  commit('target.txt');
  assert.deepEqual(Object.keys(generate(previous).comparisons),[tested,previous,...releases.slice(-12).reverse()]);
  assert.deepEqual(Object.keys(generate().comparisons),[tested]);
  git('tag','-d',...git('tag','--list').split('\n'));
  assert.deepEqual(Object.keys(generate(previous).comparisons),[tested,previous]);
});

test('never publish a truncated optional path list or drop a required baseline to meet the history budget',t=>{
  const {git,cwd,commit,tested,generate,compare}=history(t);
  const old=commit('old.txt');git('tag',name(old));
  const path='x'.repeat(180);mkdirSync(join(cwd,path));
  for(let i=0;i<360;i++)writeFileSync(join(cwd,path,i+'.txt'),'example');
  git('add',path);
  const recent=commit('recent.txt');git('tag',name(recent));
  const previous=commit('previous.txt');
  commit('latest.txt');
  const result=generate(previous);
  assert.deepEqual(Object.keys(result.comparisons),[tested,previous,recent]);
  assert.equal(result.comparisons[tested].changedFiles.length,364);
  assert.deepEqual(result.comparisons[recent].changedFiles,['latest.txt','previous.txt']);
  assert.throws(()=>compare(old,'manifest'),err=>err.stderr.includes('清单未覆盖'));
  assert.equal(compare(tested,'manifest').filesComplete,true);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const checker=fileURLToPath(new URL('../scripts/check-upstream.mjs',import.meta.url));
test('offline and WebFetch comparisons check the deployed anchor and both sides of renames',t=>{
  const dir=mkdtempSync(join(tmpdir(),'flow-upstream-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const git=(...args)=>execFileSync('git',args,{cwd:dir,encoding:'utf8'}).trim();
  const check=(...args)=>spawnSync(process.execPath,[checker,'--baseline','deployed.BASELINE',...args],{cwd:dir,encoding:'utf8'});
  const read=(...args)=>{const result=check(...args);assert.equal(result.status,0,result.stderr);return JSON.parse(result.stdout);};
  git('init','-q','-b','main');git('config','user.name','Tester');git('config','user.email','tester@example.test');
  writeFileSync(join(dir,'old'),'first\n');git('add','old');git('commit','-qm','first');
  const base=git('rev-parse','HEAD');writeFileSync(join(dir,'deployed.BASELINE'),base);
  git('branch','stable');
  const same=read('--mirror',dir);assert.equal(same.behindBy,0);assert.equal(same.patchOverlap,null);
  git('mv','old','new');writeFileSync(join(dir,'local.patch'),git('diff','--cached')+'\n');git('commit','-qm','rename');
  const head=git('rev-parse','HEAD');git('branch','-f','stable',head);
  const compared=read('--mirror',dir,'--patch','local.patch');
  assert.equal(compared.behindBy,1);assert.deepEqual(compared.patchOverlap,['new','old']);
  const payload={url:'https://api.github.com/repos/Rexhu002/flux-demand/compare/'+base+'...'+head,
    base_commit:{sha:base},merge_base_commit:{sha:base},status:'ahead',behind_by:0,total_commits:1,ahead_by:1,
    commits:[{sha:head,commit:{message:'rename'}}],files:[{filename:'new',previous_filename:'old',status:'renamed'}]};
  const json=join(dir,'compare.json');writeFileSync(json,JSON.stringify(payload));
  assert.deepEqual(read('--compare',json,'--patch','local.patch'),compared);
  payload.files=Array.from({length:300},(_,i)=>({filename:'file'+i}));writeFileSync(json,JSON.stringify(payload));
  assert.equal(read('--compare',json).filesComplete,false);
  assert.notEqual(check('--mirror',dir,'--patch','missing.patch').status,0);
  writeFileSync(join(dir,'deployed.BASELINE'),head);
  assert.notEqual(check('--compare',json).status,0);
  assert.notEqual(check('--mirror',dir,'--ref',base).status,0);
  writeFileSync(join(dir,'deployed.BASELINE'),'unknown');
  assert.notEqual(check('--mirror',dir).status,0);
});

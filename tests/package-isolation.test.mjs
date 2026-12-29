import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {copyFileSync,mkdirSync,mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {dirname,join} from 'node:path';
import test from 'node:test';
import {releaseFiles,releaseRoot} from '../scripts/release-files.mjs';

test('release package and hosted assets exclude company additions and refuse listed symlinks',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'flowdesk-release-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const files=releaseFiles();
  for(const file of files){
    mkdirSync(dirname(join(dir,file)),{recursive:true});
    copyFileSync(join(releaseRoot,file),join(dir,file));
  }
  for(const file of ['server/company-auth.mjs','scripts/private.sql','dist/company-private.js','drizzle/company.sql','tests/secret.mjs','.env']){
    writeFileSync(join(dir,file),'PRIVATE_TEST_SENTINEL');
  }
  mkdirSync(join(dir,'.openai'));
  writeFileSync(join(dir,'.openai/hosting.json'),'{}');
  execFileSync(process.execPath,['scripts/build-worker.mjs'],{cwd:dir});
  const archive=join(dir,'outputs/flowdesk.tar.gz');
  const list=execFileSync('tar',['--quoting-style=literal','-tzf',archive],{encoding:'utf8'}).trim().split('\n').sort();
  assert.deepEqual(list,[...files].sort());
  assert.ok(!readFileSync(join(dir,'dist/server/index.js'),'utf8').includes('PRIVATE_TEST_SENTINEL'));
  // Loading catches module-order errors that a syntax check cannot see.
  // Hosted Sites must not expose the self-hosted project reader.
  const {default:worker}=await import(pathToFileURL(join(dir,'dist/server/index.js')));
  const read=new Request('https://example.invalid/api/agent/v1/projects/1001/resume',
    {headers:{authorization:'Bearer '+('x'.repeat(48))}});
  assert.equal((await worker.fetch(read,{})).status,401);
  const before=readFileSync(archive);
  rmSync(join(dir,'server/local-auth.mjs'));
  symlinkSync('company-auth.mjs',join(dir,'server/local-auth.mjs'));
  assert.notEqual(spawnSync(process.execPath,['scripts/package.mjs'],{cwd:dir}).status,0);
  assert.deepEqual(readFileSync(archive),before);
});

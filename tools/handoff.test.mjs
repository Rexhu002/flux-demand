import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function setup(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'handoff 演练-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_ALLOW_PROTOCOL: 'file' };
  const git = (...args) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim();
  const run = (mode, expected = 0) => {
    const result = spawnSync(process.execPath, ['tools/handoff.mjs', mode], { cwd, env, encoding: 'utf8' });
    assert.equal(result.status, expected, result.stdout + result.stderr);
    return (result.stdout + result.stderr).trim();
  };
  mkdirSync(join(cwd, 'tools'));
  mkdirSync(join(cwd, 'docs/design'), { recursive: true });
  copyFileSync(new URL('./handoff.mjs', import.meta.url), join(cwd, 'tools/handoff.mjs'));
  const write = (file, text) => writeFileSync(join(cwd, file), text);
  const card = sha => write('HANDOFF.md', '**功能基线**　`' + sha + '`\nlocal-note');
  const commit = () => {
    git('add', '.');
    git('-c', 'user.email=fixture@example.invalid', '-c', 'user.name=Demo',
      'commit', '-q', '--allow-empty', '-m', 'fixture');
    return git('rev-parse', 'HEAD');
  };
  return { git, run, write, card, commit };
}

test('status works offline, unversioned copies cannot create a review or design handoff', t => {
  const { card, run } = setup(t);
  card('0'.repeat(40));
  assert.match(run('status'), /仅显示本地交接单/);
  for (const mode of ['review', 'design']) assert.match(run(mode, 1), /完整 Git 检出/);
});

test('only the committed demo brief goes to design, and review is pinned to a clean descendant', t => {
  const { git, run, write, card, commit } = setup(t);
  git('init', '-q');
  const base = commit();
  card(base);
  write('docs/design/today.md', 'synthetic-only\n');
  const head = commit();
  const review = run('review');
  for (const sha of [head, base]) assert.ok(review.includes(sha));
  assert.ok(!review.includes('local-note'));
  assert.match(run('status'), /已包含功能基线/);
  assert.equal(git('status', '--porcelain'), '');
  write('docs/design/today.md', 'uncommitted-note');
  write('personal.txt', 'other-note');
  assert.equal(run('design'), 'synthetic-only');
  assert.match(run('review', 1), /工作区有变更/);
  assert.match(run('status'), /工作区有变更/);
  card('a'.repeat(40));
  commit();
  assert.match(run('review', 1), /功能基线未核实/);
});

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
  const run = (mode, expected = 0, ...args) => {
    const result = spawnSync(process.execPath, ['tools/handoff.mjs', mode, ...args], { cwd, env, encoding: 'utf8' });
    assert.equal(result.status, expected, result.stdout + result.stderr);
    return (result.stdout + result.stderr).trim();
  };
  mkdirSync(join(cwd, 'tools'));
  mkdirSync(join(cwd, 'docs/design'), { recursive: true });
  mkdirSync(join(cwd, 'docs/maintenance'));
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
  for (const mode of ['review', 'design', 'maintenance', 'check']) assert.match(run(mode, 1), /完整 Git 检出/);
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

const record = 'docs/maintenance/experiment-review.md';
const sample = (changes = '保留复核限制') => [
  '# 实验复核', '## 范围与依赖', '共享材料', '## 本次变化', changes, '## 影响与回退',
  '旧接口仍可读', '## 验证', '覆盖等待状态', '## 下一步', '核对主干'
].join('\n');

test('maintenance reports committed versions per area without reading private edits or changing the design brief', t => {
  const {git, run, write, card, commit} = setup(t);
  git('init', '-q');
  const base = commit();
  card(base);
  write('docs/design/today.md', 'demo-only\n');
  const ui = commit();
  assert.deepEqual(JSON.parse(run('maintenance')).notes, []);
  write(record, sample().replace(/\n/g, '\r\n'));
  const feature = commit();
  write('docs/maintenance/other.md', sample('仅更新工具'));
  const head = commit();
  const active = JSON.parse(run('maintenance'));
  assert.equal(active.head, head);
  assert.ok(active.localOnly && active.clean && !active.shallow);
  assert.equal(active.handoff.commit, ui);
  assert.equal(active.handoff.base, base);
  assert.deepEqual(active.warnings, []);
  assert.equal(active.notes.length, 2);
  assert.deepEqual(active.notes[0], {path:record, commit:feature, title:'实验复核', scope:'共享材料',
    changes:'保留复核限制', impact:'旧接口仍可读', checks:'覆盖等待状态', next:'核对主干'});
  assert.equal(active.notes[1].commit, head);
  assert.match(run('review'), /handoff\.mjs maintenance/);
  assert.doesNotMatch(run('review'), /仅更新工具|保留复核限制/);
  write(record, sample('private-edit'));
  write('docs/maintenance/new.md', sample('private-new'));
  write('HANDOFF.md', 'private-ui');
  const dirty = run('maintenance');
  assert.doesNotMatch(dirty, /private-/);
  assert.equal(JSON.parse(dirty).clean, false);
  assert.deepEqual(JSON.parse(dirty).notes, active.notes);
  assert.match(run('check', 1, ui, record), /工作区有变更/);
  assert.equal(run('design'), 'demo-only');
});

test('check compares the named note with the preceding push, not an unrelated handoff or an older branch point', t => {
  const {git, run, write, card, commit} = setup(t);
  git('init', '-q');
  const base = commit();
  card(base);
  const ui = commit();
  assert.equal(JSON.parse(run('check', 0, base, 'HANDOFF.md')).updated.commit, ui);
  write(record, sample());
  const first = commit();
  const report = JSON.parse(run('check', 0, ui, record));
  assert.equal(report.head, first);
  assert.equal(report.updated.commit, first);
  assert.equal(report.base, ui);
  assert.match(run('check', 1, ui, 'HANDOFF.md'), /没有更新/);
  write('docs/maintenance/other.md', sample('另一个模块'));
  write('example.txt', 'change');
  commit();
  assert.match(run('check', 1, first, record), /没有更新/);
  for (const baseArg of ['HEAD', first.slice(0,7), '--all', '0'.repeat(40)])
    assert.match(run('check', 1, baseArg, record), /用法|基线不可核实/);
  for (const file of ['example.txt', 'docs/design/today.md', 'docs/maintenance/../private.md'])
    assert.match(run('check', 1, first, file), /用法/);
  write(record, sample('增加模拟覆盖'));
  const next = commit();
  assert.equal(JSON.parse(run('check', 0, first, record)).updated.commit, next);
  write(record, sample());
  commit();
  assert.match(run('check', 1, first, record), /没有更新/);
  assert.equal(git('status', '--porcelain'), '');
  card('b'.repeat(40));
  commit();
  assert.match(run('check', 1, first, 'HANDOFF.md'), /功能基线未核实/);
});

test('incomplete or ambiguous entries are reported before handoff', t => {
  const {git, run, write, card, commit} = setup(t);
  git('init', '-q');
  card('0'.repeat(40));
  const base = commit();
  for (const text of [sample(''), sample()+'\n## 本次变化\n两份记录', sample().replace('## 本次变化','')]) {
    write(record, text);
    commit();
    assert.match(run('check', 1, base, record), /本次变化/);
  }
  write('docs/maintenance/other.md', sample('独立模块'));
  commit();
  const {notes,warnings} = JSON.parse(run('maintenance'));
  assert.equal(warnings[0].path, record);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].changes, '独立模块');
});

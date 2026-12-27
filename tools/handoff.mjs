// Developer handoff only. Read local Git, never launch an agent or fetch a ref.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
function git(...args) {
  const result = spawnSync('git', ['--no-optional-locks', ...args], {
    cwd: root, encoding: 'utf8', env: { ...process.env, GIT_NO_LAZY_FETCH: '1' }
  });
  return result.status === 0 ? result.stdout.trim() : null;
}

// Keep maintenance history separate from the sanitized design handoff.
// Read only tracked Git content, even with local edits awaiting review.
const notePath = /^docs\/maintenance\/[a-z0-9][a-z0-9-]*\.md$/;
const headings = {scope:'范围与依赖', changes:'本次变化', impact:'影响与回退', checks:'验证', next:'下一步'};

function featureBase(text) {
  return text.match(/^\*\*功能基线\*\*\s+`([0-9a-f]{40})`/m)?.[1] ?? null;
}

function noteAt(head, path) {
  const text = git('show', head + ':' + path);
  const commit = git('log', '-1', '--format=%H', head, '--', path);
  if (!text || !commit) throw Error('未找到已提交的非空交接记录。');
  const title = text.match(/^# (.+)$/m)?.[1]?.trim();
  const item = {path, commit, title};
  if (path === 'HANDOFF.md') {
    item.base = featureBase(text);
    return item;
  }
  if (!title) throw Error(path + ' 缺少维护标题。');
  const sections = text.split(/^## /m).slice(1);
  for (const [key, heading] of Object.entries(headings)) {
    const matches = sections.filter(s => s.split(/\r?\n/, 1)[0].trim() === heading);
    const value = matches[0]?.split(/\r?\n/).slice(1).join('\n').trim();
    if (matches.length !== 1 || !value) throw Error(path + ' 请核对章节「' + heading + '」。');
    item[key] = value;
  }
  return item;
}

function maintenance(head, clean, mode, args) {
  const result = {schemaVersion:1, localOnly:true, head, clean,
    shallow:git('rev-parse', '--is-shallow-repository') !== 'false'};
  if (mode === 'maintenance') {
    if (args.length) throw Error('用法 node tools/handoff.mjs maintenance');
    const list = git('ls-tree', '-r', '-z', '--name-only', head, '--', 'docs/maintenance/');
    if (list === null) throw Error('无法读取已提交的维护目录。');
    result.handoff = noteAt(head, 'HANDOFF.md');
    result.notes = [];
    result.warnings = [];
    for (const path of list.split('\0').filter(path => notePath.test(path))) {
      try { result.notes.push(noteAt(head, path)); }
      catch (error) { result.warnings.push({path, error:error.message}); }
    }
  } else {
    const [base, path] = args;
    if (!clean) throw Error('工作区有变更或无法核实，先核对拟推送的提交。');
    if (args.length !== 2 || !/^[0-9a-f]{40}$/.test(base) ||
        (path !== 'HANDOFF.md' && !notePath.test(path))) {
      throw Error('用法 node tools/handoff.mjs check <上次推送或首次分支基线的完整 SHA> <维护记录路径>');
    }
    if (git('merge-base', '--is-ancestor', base, head) === null)
      throw Error('基线不可核实，请核对提交与祖先关系。');
    const note = noteAt(head, path);
    if (path === 'HANDOFF.md' && (!note.base || git('merge-base', '--is-ancestor', note.base, head) === null))
      throw Error('交接单的功能基线未核实。');
    const prior = git('ls-tree', '--name-only', base, '--', path);
    if (prior === null) throw Error('无法核实上次维护记录。');
    if (prior) {
      const old = git('show', base + ':' + path);
      if (old === null || old === git('show', head + ':' + path))
        throw Error('本次没有更新指定的维护记录，请补充本次变化与验证结果。');
    }
    Object.assign(result, {base, updated:note});
  }
  console.log(JSON.stringify(result, null, 2));
}

function main(mode = 'status', ...args) {
  if (!['status', 'design', 'review', 'maintenance', 'check'].includes(mode)) {
    throw Error('用法 node tools/handoff.mjs [status|design|review|maintenance|check]');
  }

  const head = git('rev-parse', '--verify', 'HEAD');
  // A packaged source tree can itself be inside a different Git checkout.
  const here = head && git('rev-parse', '--show-prefix') === '' &&
    git('cat-file', '-e', head + ':HANDOFF.md') !== null;
  const clean = !!here && git('status', '--porcelain', '--untracked-files=normal') === '';
  if (mode === 'maintenance' || mode === 'check') {
    if (!here) throw Error('请从包含交接单的完整 Git 检出读取维护记录。');
    return maintenance(head, clean, mode, args);
  }
  const card = readFileSync(new URL('../HANDOFF.md', import.meta.url), 'utf8');
  if (!here) {
    if (mode !== 'status') throw Error('请从包含交接单的完整 Git 检出生成对外说明。');
    console.log('当前没有可核实的 Git 版本，仅显示本地交接单。\n\n' + card.trim());
    return;
  }
  if (mode === 'design') {
    // One reviewed public input. Never concatenate the working copy, notes or logs.
    const brief = git('show', head + ':docs/design/today.md');
    if (!brief) throw Error('当前提交未提供首屏模拟任务。');
    console.log(brief);
    return;
  }

  const base = featureBase(card);
  const includesBase = base && git('merge-base', '--is-ancestor', base, head) !== null;
  if (mode === 'review') {
    if (!clean) throw Error('工作区有变更或无法核实。先检查并整理拟交付的改动。');
    if (!includesBase) throw Error('功能基线未核实。请检查分支和历史完整性。');
    console.log([
      '请只审查流策提交 ' + head + '。先核对 git rev-parse HEAD，若不符请反馈实际版本。',
      '核对功能基线 ' + base + ' 的祖先关系。阅读 AGENTS.md、HANDOFF.md 和 docs/product-decisions.md。',
      '运行 node tools/handoff.mjs maintenance，按本次任务读取相应模块记录。',
      '按当前交接范围检查增量、权限及回归。只用合成数据。按严重度列问题、可复现步骤、实测结果与未验证事项。',
      '不要修改业务数据、提交、推送或部署。结果仅适用于上述提交。'
    ].join('\n'));
    return;
  }
  console.log([
    '本地 HEAD ' + head,
    clean ? '工作区干净' : '工作区有变更或无法核实，请先查 git status -sb',
    includesBase ? '已包含功能基线' : '未核实功能基线，请检查分支或浅克隆',
    '未联网检查主干、稳定版或其他机器上的进度。',
    '模块维护记录见 node tools/handoff.mjs maintenance。',
    '', card.trim()
  ].join('\n'));
}

try { main(...process.argv.slice(2)); }
catch (error) { console.error(error.message); process.exitCode = 1; }

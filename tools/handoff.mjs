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

function main(mode = 'status') {
  if (!['status', 'design', 'review'].includes(mode)) {
    throw Error('用法 node tools/handoff.mjs [status|design|review]');
  }

  const head = git('rev-parse', '--verify', 'HEAD');
  // A packaged source tree can itself be inside a different Git checkout.
  const here = head && git('rev-parse', '--show-prefix') === '' &&
    git('cat-file', '-e', head + ':HANDOFF.md') !== null;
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

  const base = card.match(/^\*\*功能基线\*\*\s+`([0-9a-f]{40})`/m)?.[1];
  const includesBase = base && git('merge-base', '--is-ancestor', base, head) !== null;
  const clean = git('status', '--porcelain', '--untracked-files=normal') === '';
  if (mode === 'review') {
    if (!clean) throw Error('工作区有变更或无法核实。先检查并整理拟交付的改动。');
    if (!includesBase) throw Error('功能基线未核实。请检查分支和历史完整性。');
    console.log([
      '请只审查流策提交 ' + head + '。先核对 git rev-parse HEAD，若不符请反馈实际版本。',
      '核对功能基线 ' + base + ' 的祖先关系。阅读 AGENTS.md、HANDOFF.md 和 docs/product-decisions.md。',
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
    '', card.trim()
  ].join('\n'));
}

try { main(process.argv[2]); }
catch (error) { console.error(error.message); process.exitCode = 1; }

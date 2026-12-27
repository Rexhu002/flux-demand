#!/bin/zsh
set -eu
cd -- "$(dirname -- "$0")"
export PATH="/usr/local/bin:/opt/homebrew/bin:/opt/homebrew/opt/node@24/bin:/usr/local/opt/node@24/bin:/usr/bin:/bin:$PATH"
for runtime in /usr/local/bin/node /opt/homebrew/opt/node@24/bin/node /usr/local/opt/node@24/bin/node /opt/homebrew/bin/node "$(command -v node || true)"; do
  if [[ -x "$runtime" && "$("$runtime" --version)" == v24.* ]]; then
    exec "$runtime" --disable-warning=ExperimentalWarning 程序/tools/local-trial.mjs --serve "$@"
  fi
done
echo '需要 Node.js 24。请检查本机 Node.js 路径。' >&2
exit 1

#!/usr/bin/env bash
# Sync the published source commit and verify the remote branch.
set -euo pipefail
root=$(git rev-parse --show-toplevel)
cd "$root"
if [[ $# != 1 || ! $1 =~ ^[[:xdigit:]]{40}$ ]]; then
  echo 'Usage: scripts/sync-github.sh <published full commit SHA>' >&2
  exit 2
fi
commit=$(git rev-parse --verify "$1^{commit}")
git merge-base --is-ancestor "$commit" refs/remotes/origin/main || {
  echo 'The commit must already exist in the Sites source branch.' >&2
  exit 1
}
mirror=''
if [[ -f .github/mirror-repository ]]; then
  mirror=$(cat .github/mirror-repository)
fi
target=$(git config --get flowdesk.githubRepository || true)
target=${target:-$mirror}
if [[ ! $target =~ ^[A-Za-z0-9-]+/[A-Za-z0-9_.-]+$ ]]; then
  echo 'Configure the destination with git config flowdesk.githubRepository OWNER/REPO.' >&2
  exit 2
fi
private=$(gh api "repos/$target" --jq '.private')
if [[ $private != true && ( $private != false || $target != "$mirror" ) ]]; then
  echo 'For a public destination, use the repository recorded in .github/mirror-repository.' >&2
  exit 1
fi
url="https://github.com/$target.git"
github_git=(git -c http.extraHeader= -c credential.https://github.com.helper= -c 'credential.https://github.com.helper=!gh auth git-credential')
export GIT_TERMINAL_PROMPT=0
"${github_git[@]}" push "$url" "$commit:refs/heads/main"
remote_ref=$("${github_git[@]}" ls-remote --exit-code "$url" refs/heads/main)
if [[ ${remote_ref%%$'\t'*} != "$commit" ]]; then
  echo 'GitHub main does not match the published commit.' >&2
  exit 1
fi
echo "Verified https://github.com/$target at $commit"

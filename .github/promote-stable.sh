#!/usr/bin/env bash
set -euo pipefail
sha=$(git rev-parse HEAD)
if [[ "$(git ls-remote origin refs/heads/main | cut -f1)" != "$sha" ]]; then exit 0; fi
previous=$(git ls-remote origin refs/heads/stable | cut -f1)
tag=stable-${sha:0:12}
if [[ "$previous" != "$sha" ]]; then
  if [[ -n "$previous" ]]; then git fetch origin refs/heads/stable && git merge-base --is-ancestor "$previous" "$sha"; fi
  node scripts/package.mjs
  node .github/stable-manifest.mjs "$previous"
  (cd outputs && sha256sum --check SHA256SUMS)
  # Draft assets are complete before stable moves. A retry can finish an existing draft.
  if ! gh release view "$tag" >/dev/null 2>&1; then
    gh release create "$tag" --target "$sha" --title "$tag" --notes-file stable-notes.md --draft
  else
    gh release edit "$tag" --notes-file stable-notes.md
  fi
  gh release upload "$tag" stable.json outputs/flowdesk.tar.gz outputs/SHA256SUMS --clobber
  git push origin "$sha:refs/heads/stable"
fi
gh release edit "$tag" --draft=false --latest

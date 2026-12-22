#!/usr/bin/env bash
# Merges conflicted translation catalogs key by key. Where both sides changed a string, upstream
# wins and the replaced fork string is printed. Run from the root of the worktree being merged.
set -euo pipefail

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

git diff --name-only --diff-filter=U -- '*/i18n/translations/*.json' >"$work/files"
while read -r file; do
  git show ":1:$file" >"$work/base.json"
  git show ":2:$file" >"$work/fork.json"
  git show ":3:$file" >"$work/upstream.json"
  jq -s '
    . as [$base, $fork, $upstream]
    | $fork + ($upstream | with_entries(
        .key as $key | select(.value != $base[$key] or ($fork | has($key) | not))))
  ' "$work/base.json" "$work/fork.json" "$work/upstream.json" >"$work/merged.json"
  cp "$work/merged.json" "$file"
  git add -- "$file"
  echo "merged $file"
  jq -r --slurpfile base "$work/base.json" --slurpfile upstream "$work/upstream.json" '
    to_entries[]
    | select($base[0][.key] != null and $upstream[0][.key] != null)
    | select(.value != $base[0][.key] and .value != $upstream[0][.key])
    | select($upstream[0][.key] != $base[0][.key])
    | "  replaced \(.key): \(.value | tojson) -> \($upstream[0][.key] | tojson)"
  ' "$work/fork.json"
done <"$work/files"

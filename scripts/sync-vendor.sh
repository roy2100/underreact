#!/usr/bin/env bash
# Sync vendored underreact (src/, optional x/, optional scripts/check-underreact.ts)
# into one or more downstream app directories.
#
# Usage:
#   ./scripts/sync-vendor.sh ../feedoverflow/client ../daylog/web
set -euo pipefail

if [ "$#" -eq 0 ]; then
  echo "Usage: $0 <app-dir> [<app-dir> ...]" >&2
  exit 1
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VERSION="$(sed -n 's/.*"version"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$ROOT/package.json" | head -n 1)"

for raw_dir in "$@"; do
  if [ ! -d "$raw_dir" ]; then
    echo "error: directory not found: $raw_dir" >&2
    exit 1
  fi
  app_dir="$(cd "$raw_dir" && pwd)"

  if [ -d "$app_dir/src/vendor/underreact" ]; then
    vendor_dir="$app_dir/src/vendor/underreact"
  elif [ -d "$app_dir/vendor/underreact" ]; then
    vendor_dir="$app_dir/vendor/underreact"
  else
    echo "skip: no vendor/underreact found in $app_dir" >&2
    continue
  fi

  cp "$ROOT/src"/*.ts "$ROOT/src/AGENTS.md" "$vendor_dir/"
  synced="src"

  if [ -d "$vendor_dir/x" ]; then
    rsync -a --delete --exclude='*.test.tsx' "$ROOT/x/" "$vendor_dir/x/"
    synced="$synced, x"
  fi

  if [ -f "$app_dir/scripts/check-underreact.ts" ]; then
    cp "$ROOT/scripts/check-underreact.ts" "$app_dir/scripts/check-underreact.ts"
    synced="$synced, check-underreact.ts"
  fi

  printf "synced underreact v%s (%s) -> %s\n" "$VERSION" "$synced" "$app_dir"
done

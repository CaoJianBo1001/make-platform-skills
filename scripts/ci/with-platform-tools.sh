#!/usr/bin/env bash
# Only the approved runner supplies manifests. Install outside both snapshots.
set -euo pipefail
source_dir="$(cd "$(dirname "$0")" && pwd)"
work="$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/platform-tools.XXXXXXXX")"
trap 'rm -rf "$work"' EXIT
cp "$source_dir"/tools/package{,-lock}.json "$work/"
echo '[ci] preparing pinned build, audit and workspace tools' >&2
(
  cd "$work"
  npm ci --ignore-scripts --no-audit --no-fund --include=dev --include=optional \
    --userconfig=/dev/null --registry=https://registry.npmjs.org/ >&2
)
export CI_PLATFORM_MODULES="$work/node_modules"
"$@"

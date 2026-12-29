#!/usr/bin/env bash
# GitHub invokes the same runner for collection, independent scans and aggregation.
set -euo pipefail
export CI_OUTPUT="$RUNNER_TEMP/ci-artifacts"
test "$(git rev-parse HEAD)" = "$GITHUB_SHA"
if [[ "$GITHUB_EVENT_NAME" == push ]]; then
  base="$(node -p 'require(process.env.GITHUB_EVENT_PATH).before')"
  if [[ "$base" =~ ^0{40}$ ]]; then base="$(git rev-parse HEAD^1)"; fi
  export CI_PUSH_BASE="$base"
else
  base="$(node -p 'require(process.env.GITHUB_EVENT_PATH).pull_request.base.sha')"
  head="$(node -p 'require(process.env.GITHUB_EVENT_PATH).pull_request.head.sha')"
  test "$(git rev-parse HEAD^1)" = "$base"
  test "$(git rev-parse HEAD^2)" = "$head"
fi
[[ "$base" =~ ^[0-9a-f]{40}$ ]]
if [[ "$1" == collect ]]; then
  exec node scripts/ci/run.mjs collect
fi
export CI_BASE_ROOT="$RUNNER_TEMP/ci-target"
mkdir "$CI_BASE_ROOT"
git archive "$base" | tar -x -C "$CI_BASE_ROOT"
# Run the approved checker from the target. Only the initial adoption has no such tool.
tool="$CI_BASE_ROOT/scripts/ci/run.mjs"
if [[ ! -f "$CI_BASE_ROOT/ci/contracts.yml" ]]; then tool=scripts/ci/run.mjs; fi
if [[ "$1" == compare ]]; then
  exec bash "$(dirname "$tool")/with-platform-tools.sh" node "$tool" compare --platform
fi
exec node "$tool" "$1" --platform

# Source at the start of an existing test step. The preload logs only the
# top-level Node test programs, leaving npm and their subprocesses alone.
: "${RUNNER_TEMP:?Set RUNNER_TEMP to an isolated run directory}"
export CI_SUITE="$1"
shift
export CI_PACKAGES="$*"
export CI_EVIDENCE_DIR="$RUNNER_TEMP/ci-artifacts"
export NODE_OPTIONS="--import=$(node -p 'require("node:url").pathToFileURL("scripts/ci/record-entry.mjs").href')"

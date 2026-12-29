// The reviewer ships the same transition table and evidence boundaries as the CI checker.
export * from '../../skills/qfei-review-skills/scripts/ci/comparison-rules.mjs';

export const replayCommand = (id) => 'node scripts/ci/replay.mjs "$BASE" "$CANDIDATE" ' + id;

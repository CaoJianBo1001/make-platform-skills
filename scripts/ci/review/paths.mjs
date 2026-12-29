// Keep these ordered patterns aligned with the team's required-reviewer rule.
// The bot and the review adapter both import the trusted revision of this file.
export const reviewerPaths = Object.freeze([
  '.github/workflows/**',
  '.github/CODEOWNERS',
  'ci/contracts.yml',
  'ci/review-rules/**',
  'ci/platform-evidence.json',
  'ci/poc-evidence.json',
  'skills/qfei-review-skills/**',
  'scripts/lint-skill-metadata.mjs',
  'scripts/check-installed-skill-links.mjs',
  'scripts/ci/**',
  '!scripts/ci/**/*.md',
  '!scripts/ci/**/*.mdx',
  '!scripts/ci/tests/**',
  'scripts/ci/tests/platform-evidence.test.mjs',
  'scripts/ci/tests/poc-evidence.test.mjs',
]);

// Only the literal, directory and Markdown patterns above are supported.
// Last matching rule wins, including both evidence tests after tests/**.
export function changesReviewer(path) {
  if (!path) return false;
  let required = false;
  for (const entry of reviewerPaths) {
    const exclude = entry.startsWith('!');
    const pattern = exclude ? entry.slice(1) : entry;
    const [dir, suffix] = pattern.split('**/*');
    const match =
      suffix !== undefined
        ? path.startsWith(dir) && path.endsWith(suffix)
        : pattern.endsWith('/**')
          ? path.startsWith(pattern.slice(0, -2))
          : path === pattern;
    if (match) required = !exclude;
  }
  return required;
}

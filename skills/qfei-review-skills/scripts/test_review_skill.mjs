#!/usr/bin/env node
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { reviewSkill } from "./review_skill.mjs";

const currentDir = path.dirname(fileURLToPath(import.meta.url));

const writeFile = (filePath, content) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
};

const createSkill = (root, name, skillMd, extraFiles = {}) => {
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { recursive: true });
  writeFile(path.join(dir, "SKILL.md"), skillMd);
  for (const [relative, content] of Object.entries(extraFiles)) {
    writeFile(path.join(dir, relative), content);
  }
  return dir;
};

const withTempDir = (title, run) => test(title, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "qfei-review-skills-test-"));
  try {
    run(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

withTempDir("接受完整单元和有效引用", (root) => {
  const valid = createSkill(
    root,
    "valid-skill",
    `---
name: valid-skill
version: 1.0.0
description: Use when reviewing valid sample skill folders for company skill standards, metadata, trigger quality, references, scripts, boundaries, and validation readiness. Does not review runtime product code.
metadata:
  homepage: https://example.com/valid-skill
---

# valid-skill

Use this sample for tests.

Read \`references/checklist.md\` when a detailed checklist is needed.
`,
    {
      "references/checklist.md": "# Checklist\n\nShort reference.",
      "agents/openai.yaml": `interface:
  display_name: "Valid Skill"
  short_description: "Review valid skill sample"
  default_prompt: "Use $valid-skill to review this sample skill."
`,
    },
  );

  const report = reviewSkill(valid);
  assert.equal(report.summary.Critical, 0);
  assert.equal(report.summary.Major, 0);
});

withTempDir("拒绝入口缺失", (root) => {
  const missingSkill = path.join(root, "missing-skill");
  fs.mkdirSync(missingSkill);
  const report = reviewSkill(missingSkill);
  assert.equal(report.summary.Critical, 1);
  assert.equal(report.findings[0].code, "skill-md-missing");
});

withTempDir("识别元数据和断链问题", (root) => {
  const bad = createSkill(
    root,
    "bad-skill",
    `---
name: other-name
tags: review
---

# bad-skill

Read \`references/missing.md\`.
`,
    {
      "README.md": "# Redundant",
    },
  );

  const report = reviewSkill(bad);
  assert(report.findings.some((finding) => finding.code === "skill-name-folder-mismatch"));
  assert(report.findings.some((finding) => finding.code === "frontmatter-description-missing"));
  assert(report.findings.some((finding) => finding.code === "frontmatter-nonstandard-key"));
  assert(report.findings.some((finding) => finding.code === "redundant-doc-file"));
  assert(report.findings.some((finding) => finding.code === "broken-local-reference"));
});

withTempDir("识别已发布版本字段丢失", (root) => {
  const versioned = createSkill(
    root,
    "versioned-skill",
    `---
name: versioned-skill
version: 1.0.0
description: Use when reviewing versioned skill folders for company skill standards, metadata, trigger quality, references, scripts, boundaries, and validation readiness. Does not review runtime product code.
---

# versioned-skill
`,
    {
      "agents/openai.yaml": `interface:
  display_name: "Versioned Skill"
  short_description: "Review versioned skill sample"
  default_prompt: "Use $versioned-skill to review this sample skill."
`,
    },
  );

  const baseDir = path.join(root, "baseline");
  fs.cpSync(versioned, baseDir, { recursive: true });

  writeFile(
    path.join(versioned, "SKILL.md"),
    `---
name: versioned-skill
description: Use when reviewing versioned skill folders for company skill standards, metadata, trigger quality, references, scripts, boundaries, and validation readiness. Does not review runtime product code.
---

# versioned-skill
`,
  );

  const report = reviewSkill(versioned, { baseDir });
  assert(report.findings.some((finding) => finding.code === "frontmatter-version-metadata-deleted"));
});

withTempDir("允许版本字段兼容迁移", (root) => {
  const versioned = createSkill(
    root,
    "version-migration-skill",
    `---
name: version-migration-skill
version: 1.0.0
description: Use when reviewing version migration skill folders for company skill standards, metadata, trigger quality, references, scripts, boundaries, and validation readiness. Does not review runtime product code.
---

# version-migration-skill
`,
    {
      "agents/openai.yaml": `interface:
  display_name: "Version Migration Skill"
  short_description: "Review version migration sample"
  default_prompt: "Use $version-migration-skill to review this sample skill."
`,
    },
  );

  const baseDir = path.join(root, "baseline");
  fs.cpSync(versioned, baseDir, { recursive: true });

  writeFile(
    path.join(versioned, "SKILL.md"),
    `---
name: version-migration-skill
description: Use when reviewing version migration skill folders for company skill standards, metadata, trigger quality, references, scripts, boundaries, and validation readiness. Does not review runtime product code.
metadata:
  version: 1.0.1
---

# version-migration-skill
`,
  );

  const report = reviewSkill(versioned, { baseDir });
  assert(!report.findings.some((finding) => finding.code === "frontmatter-version-metadata-deleted"));
});

withTempDir("识别未交接的职责重叠", (root) => {
  const target = createSkill(
    root,
    "ui-skill",
    `---
name: ui-skill
description: Use when designing frontend UI, layout, shell, table, route, component, field, drawer, responsive, state, and filter behavior for Make apps. Does not own auth behavior.
---

# ui-skill

Own frontend UI work.
`,
  );
  const related = createSkill(
    root,
    "other-ui-skill",
    `---
name: other-ui-skill
description: Use when designing frontend UI, layout, shell, table, route, component, field, drawer, responsive, state, and filter behavior for Make apps. Does not own auth behavior.
---

# other-ui-skill

Own frontend UI work.
`,
  );

  const report = reviewSkill(target, { relatedDirs: [related] });
  assert(report.findings.some((finding) => finding.code === "related-skill-overlap-without-handoff"));
});

withTempDir("命令行返回可解析的评审报告", (root) => {
  const valid = createSkill(
    root,
    "json-skill",
    `---
name: json-skill
description: Use when reviewing JSON output for company skill standards, metadata, trigger quality, references, scripts, boundaries, and validation readiness. Does not review product code.
---

# json-skill
`,
    {
      "agents/openai.yaml": `interface:
  display_name: "Json Skill"
  short_description: "Review JSON output sample"
  default_prompt: "Use $json-skill to review this sample skill."
`,
    },
  );

  const result = spawnSync(
    process.execPath,
    [path.join(currentDir, "review_skill.mjs"), valid, "--json"],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 0);
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.skillDir, valid);
  assert(Array.isArray(parsed.findings));
});

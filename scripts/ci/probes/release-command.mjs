// Only literal workspace test selectors are data. No script or executable is copied from a revision.
import { spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { debuglog } from 'node:util';

const debug = debuglog('comparison');
const id = 'release.filtered-test';
const expected = '工作区测试必须确实执行目标用例，包名不匹配或目标测试路径缺失时不得返回成功';
export const releaseCommandCases = [{ id, expected }];
const version = '10.20.0';
const candidate = (text) =>
  /\bpnpm\b/.test(text) &&
  /(?:--filter\b|\s-F\b|--dir\b[\s\S]*?\bexec\b)/.test(text) &&
  /\btest\b/.test(text);
const literal = /^(?:@[a-z0-9][a-z0-9_.-]*\/)?[a-z0-9][a-z0-9_.-]*$/i;
const safePath = /^(?:[A-Za-z0-9_][A-Za-z0-9_.-]*\/)*[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

function localPath(value) {
  return value?.replace(/^\.\//, '');
}

function safeSegment(value) {
  return (
    value &&
    value.length <= 160 &&
    safePath.test(value) &&
    !/(?:^|\/)(?:package\.json|node_modules|pnpm-workspace\.yaml|observations\.json|observer\.mjs)(?:\/|$)/i.test(
      value,
    )
  );
}

// Only one fully quoted literal is allowed. The package/path allowlists below
// still reject interpolation, shell operators and concatenated fragments.
const unquote = (word) => word.replace(/^(['"])(.+)\1$/, '$2');

// These switches take no value. They locate the script but are not replayed:
// silently dropping a switch on a real test would change its semantics.
const runFlags = new Set([
  '--parallel',
  '--stream',
  '--silent',
  '--recursive',
  '-r',
  '--aggregate-output',
  '--if-present',
]);

function command(text) {
  const words = text
    .trim()
    .split(/[ \t]+/)
    .map(unquote);
  if (!candidate(words.join(' '))) return [];
  if (/[;&|\r\n]/.test(text.trim())) return [null];
  if (words[0] === 'corepack') words.shift();
  if (words.shift() !== 'pnpm') return [null];
  if (words[0] === '--dir') {
    const [, directory, exec, runner, flag, path] = words;
    if (!words.slice(3).some((word) => /^--test\b/.test(word) || word === 'test')) return [];
    const dir = localPath(directory),
      selector = localPath(path);
    if (
      words.length !== 6 ||
      exec !== 'exec' ||
      runner !== 'node' ||
      flag !== '--test' ||
      !safeSegment(dir) ||
      !safeSegment(selector)
    )
      return [null];
    return [{ dir, selector }];
  }
  let name,
    strict = false,
    unsupported = false;
  while (words[0]?.startsWith('-')) {
    const flag = words.shift();
    if (flag === '--fail-if-no-match' && !strict) strict = true;
    else if (!name && ['--filter', '-F'].includes(flag)) name = words.shift();
    else if (!name && flag.startsWith('--filter=')) name = unquote(flag.slice('--filter='.length));
    else if (runFlags.has(flag)) unsupported = true;
    else return [null];
  }
  if (!name || name.length > 160 || !literal.test(name)) return [null];
  const run = words[0] === 'run';
  if (run) {
    words.shift();
    while (runFlags.has(words[0])) {
      unsupported = true;
      words.shift();
    }
  }
  const script = words.shift();
  if (script !== 'test') {
    // An explicit script owns its arguments. Without run, distinguish
    // forwarded arguments after -- from a possible runner's own --test.
    if (!script || /^(?:-|test\b)/.test(script) || /[$`]/.test(script)) return [null];
    const option = words.indexOf('--test');
    const separator = words.indexOf('--');
    if (!run && option >= 0 && (separator < 0 || option < separator)) return [null];
    return [];
  }
  if (unsupported) return [null];
  if (words[0] === '--') words.shift();
  if (!words.length) return [{ name, strict }];
  const selector = localPath(words[0]);
  if (words.length !== 1 || !safeSegment(selector)) return [null];
  return [{ name, strict, selector }];
}

// Raw HTML blocks consume fence-looking text until their own terminator.
// Ordinary block tags (including details/summary) resume Markdown at a blank line.
const blank = /^\s*$/;
const blockTag = /^ {0,3}<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?=[ \t]|\/?>|$)/i;

function htmlTerminator(line) {
  if (/^ {0,3}<(?:pre|script|style|textarea)(?=[ \t>]|$)/i.test(line))
    return /<\/(?:pre|script|style|textarea)>/i;
  if (/^ {0,3}<!--/.test(line)) return /-->/;
  if (/^ {0,3}<\?/.test(line)) return /\?>/;
  if (/^ {0,3}<!\[CDATA\[/.test(line)) return /\]\]>/;
  if (/^ {0,3}<![a-z]/i.test(line)) return />/;
  if (blockTag.test(line)) return blank;
}

// Fences start within three columns of their own container, not necessarily
// the document margin. Keep both list and quote prefixes until their block ends.
function* fencedPackages(document) {
  const containers = [];
  let fence;
  let htmlEnd;
  let paragraph = false;
  let emptyItem = false;
  for (const raw of document.split(/\r\n?|\n/)) {
    // Expand indentation at tab stops. Never change tabs inside package strings.
    let line = raw.replace(/^[ >\t]*(?:(?:[-+*]|\d{1,9}[.)])[ \t]+)?/, (prefix) => {
      let expanded = '';
      for (const ch of prefix) expanded += ch === '\t' ? ' '.repeat(4 - (expanded.length % 4)) : ch;
      return expanded;
    });
    let depth = 0;
    for (const width of containers) {
      const prefix = width === 'quote' ? line.match(/^ {0,3}> ?/)?.[0] : ' '.repeat(width);
      if (!prefix || !line.startsWith(prefix)) break;
      line = line.slice(prefix.length);
      depth++;
    }
    if (!line.trim()) {
      // A blank line can stay in a list but ends an unmarked quote.
      while (typeof containers[depth] === 'number') depth++;
      if (depth === containers.length) {
        if (emptyItem) containers.pop();
        if (htmlEnd === blank) htmlEnd = undefined;
        emptyItem = paragraph = false;
        if (fence?.package) fence.lines.push('');
        continue;
      }
    }
    emptyItem = false;
    if (depth < containers.length) {
      // A continuation may omit a list or quote prefix until a new block starts.
      if (
        paragraph &&
        line.trim() &&
        !/^ {0,3}(?:>|#{1,6}(?: |$)|`{3,}|~{3,}|(?:[-*+]|\d{1,9}[.)])(?: |$))/.test(line)
      )
        continue;
      paragraph = false;
      containers.length = depth;
      if (fence?.package) yield fence;
      fence = undefined;
      htmlEnd = undefined;
    }
    if (fence) {
      const close = line.match(/^ {0,3}(`+|~+)[ \t]*$/);
      if (close?.[1].startsWith(fence.marker)) {
        if (fence.package) yield fence;
        fence = undefined;
      } else if (fence.package) fence.lines.push(line);
      continue;
    }
    if (htmlEnd) {
      if (htmlEnd.test(line)) htmlEnd = undefined;
      continue;
    }
    while (line) {
      // A thematic break takes precedence over another list marker at any depth.
      if (/^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(line)) {
        line = '';
        break;
      }
      const quote = line.match(/^ {0,3}> ?/);
      const marker = line.match(/^( {0,3}(?:[-+*]|\d{1,9}[.)]))( +|$)/);
      if (!quote && !marker) break;
      emptyItem = marker && marker[0] === line;
      if (paragraph && marker && (emptyItem || (/^ *\d/.test(marker[1]) && !/^ *1[.)]$/.test(marker[1])))) {
        emptyItem = false;
        break;
      }
      paragraph = false;
      const width = quote
        ? quote[0].length
        : marker[1].length + (emptyItem || marker[2].length > 4 ? 1 : marker[2].length);
      containers.push(quote ? 'quote' : width);
      line = line.slice(width);
    }
    paragraph = false;
    htmlEnd = htmlTerminator(line);
    if (htmlEnd) {
      if (htmlEnd.test(line)) htmlEnd = undefined;
      continue;
    }
    const open = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (!open || (open[1][0] === '`' && open[2].includes('`'))) {
      paragraph = !!line.trim() && !/^ {0,3}(?:#{1,6}(?: |$)|[-=]+ *$)/.test(line);
      continue;
    }
    const language = open[2].trim().split(/[ \t]/, 1)[0];
    fence = { marker: open[1], package: /^(?:jsonc?|package\.json)?$/i.test(language), lines: [] };
  }
  if (fence?.package) yield fence;
}

// A null entry is an example requiring review. Placeholders outside package scripts are not commands.
export function workspaceTests(document) {
  const result = [];
  for (const { lines } of fencedPackages(document)) {
    const body = lines.join('\n');
    if (!/"scripts"\s*:/.test(body)) continue;
    try {
      const { scripts } = JSON.parse(body);
      for (const script of Object.values(scripts ?? {})) {
        if (typeof script === 'string') result.push(...command(script));
      }
    } catch {
      // Broken JSON cannot be replayed. Keep quoted options visible for review.
      if (candidate(body.replace(/\\?["']/g, ' '))) result.push(null);
    }
  }
  return result;
}

// Use final test-runner events from the trusted reporter. Logs printed by a script are never evidence.
export function testOutcome(exit, events, target) {
  if (exit !== 0) return 'failed';
  if (!Array.isArray(events)) return 'unverified';
  const summary = events.at(-1);
  const counts = summary?.data?.counts;
  if (
    summary?.type !== 'test:summary' ||
    summary.data?.file ||
    summary.data?.success !== true ||
    !Number.isSafeInteger(counts?.passed) ||
    counts.passed < 0 ||
    counts.failed !== 0 ||
    counts.cancelled !== 0
  )
    return 'unverified';
  if (!counts.passed) return 'empty';
  const passed = events.some((event) => {
    const data = event?.data;
    return (
      event?.type === 'test:pass' &&
      data?.name === target &&
      (data.skip === undefined || data.skip === false) &&
      (data.todo === undefined || data.todo === false) &&
      data.details?.type === 'test'
    );
  });
  return passed ? 'executed' : 'wrong-test';
}

const reporter = `import { writeFileSync } from 'node:fs';
export default async function* observe(source) {
  const events = [];
  for await (const event of source) {
    if (event.type === 'test:pass' || event.type === 'test:summary') events.push(event);
  }
  writeFileSync('observations.json', JSON.stringify(events), { flag: 'wx' });
}`;
const target = 'workspace contract';
const sample = (name) => `import('node:test').then(({test}) => test('${name}', () => {}));`;

function invoke(pnpm, cwd, args) {
  const result = spawnSync(process.execPath, [pnpm, ...args], {
    cwd,
    encoding: 'utf8',
    timeout: 15000,
    maxBuffer: 65536,
    env: {
      PATH: dirname(process.execPath) + ':/usr/bin:/bin',
      HOME: cwd,
      TMPDIR: cwd,
      CI: 'true',
      npm_config_offline: 'true',
      npm_config_ignore_pnpmfile: 'true',
    },
  });
  if (result.error || result.signal) throw Error('runner_unavailable');
  return result;
}

function observe(pkg, result) {
  const report = join(pkg, 'observations.json');
  const events = JSON.parse(readFileSync(report, 'utf8'));
  rmSync(report);
  return testOutcome(result.status, events, target);
}

// The same literal selector must reach a known test. Counterexamples only change host contents.
function direct(pnpm, cwd, pkg, file, spec) {
  const run = () =>
    invoke(pnpm, cwd, [
      '--dir',
      spec.dir,
      'exec',
      'node',
      '--test',
      '--test-reporter=' + relative(pkg, join(cwd, 'observer.mjs')),
      spec.selector,
    ]);
  const matched = observe(pkg, run());
  writeFileSync(file, sample('different'));
  const wrongCase = observe(pkg, run());
  writeFileSync(file, '');
  const empty = observe(pkg, run());
  rmSync(file);
  const missing = run().status;
  rmSync(pkg, { recursive: true, force: true });
  const misplaced = run().status;
  return { spec, matched, wrongCase, empty, missing, misplaced };
}

function filtered(pnpm, cwd, pkg, spec) {
  const run = (name) => {
    const scripts = { test: 'node --test --test-reporter=../observer.mjs' };
    writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name, private: true, scripts }));
    const args = ['--filter', spec.name];
    if (spec.strict) args.push('--fail-if-no-match');
    args.push('test');
    if (spec.selector) args.push('--', spec.selector);
    return invoke(pnpm, cwd, args);
  };
  const matched = observe(pkg, run(spec.name));
  const miss = run(spec.name === 'unrelated-workspace' ? 'different-workspace' : 'unrelated-workspace');
  if (!/No projects matched the filters/.test(miss.stdout + miss.stderr)) throw Error('unverified_filter');
  return { spec, matched, unmatched: miss.status };
}

function exercise(pnpm, work, spec) {
  const cwd = mkdtempSync(join(work, 'release-'));
  try {
    const pkg = join(cwd, spec.dir ?? 'unit');
    const file = join(pkg, spec.selector ?? 'contract.test.cjs');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, sample(target), { flag: 'wx' });
    writeFileSync(join(cwd, 'observer.mjs'), reporter);
    writeFileSync(
      join(cwd, 'package.json'),
      JSON.stringify({ private: true, packageManager: 'pnpm@' + version }),
    );
    if (spec.dir) {
      writeFileSync(join(pkg, 'package.json'), JSON.stringify({ private: true, name: 'fixture' }));
      return direct(pnpm, cwd, pkg, file, spec);
    }
    writeFileSync(join(cwd, 'pnpm-workspace.yaml'), 'packages: ["unit"]\n');
    return filtered(pnpm, cwd, pkg, spec);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

function exactly(value, keys) {
  return (
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

// External host replays may supply only raw outcomes. The CI gate additionally
// requires the exact executed spec from each observation in both inventories.
function verdict(command) {
  if (command?.matched !== 'executed') return 'incomplete';
  const { spec, ...observed } = command;
  if (exactly(observed, ['matched', 'unmatched']) && [0, 1].includes(observed.unmatched))
    return observed.unmatched === 0 ? 'fail' : 'pass';
  if (
    !exactly(observed, ['matched', 'wrongCase', 'empty', 'missing', 'misplaced']) ||
    observed.wrongCase !== 'wrong-test' ||
    !['wrong-test', 'empty'].includes(observed.empty) ||
    ![0, 1].includes(observed.missing) ||
    ![0, 1].includes(observed.misplaced)
  )
    return 'incomplete';
  return observed.missing === 0 || observed.misplaced === 0 ? 'fail' : 'pass';
}

export function evaluateReleaseCommands(actual) {
  let status = 'incomplete';
  if (exactly(actual, ['reason']) && actual.reason === 'no_workspace_test_example') status = 'unsupported';
  if (
    exactly(actual, ['commands']) &&
    Array.isArray(actual.commands) &&
    actual.commands.length &&
    actual.commands.length <= 8
  ) {
    const statuses = Array.from(actual.commands, verdict);
    status = statuses.includes('incomplete') ? 'incomplete' : statuses.includes('fail') ? 'fail' : 'pass';
  }
  return [{ id, status, expected, actual: actual ?? null }];
}

// Keep the same deterministic order for execution and independent checks against the snapshot.
export function releaseSpecs(root) {
  const skills = join(root, 'skills');
  if (!lstatSync(skills).isDirectory()) throw Error('missing_skills');
  const specs = new Set();
  for (const file of readdirSync(skills, { recursive: true, withFileTypes: true })) {
    if (!file.isFile() || !file.name.endsWith('.md')) continue;
    const body = readFileSync(join(file.parentPath, file.name), 'utf8');
    for (const spec of workspaceTests(body)) specs.add(JSON.stringify(spec));
  }
  return [...specs].sort().map((s) => JSON.parse(s));
}

export async function releaseCommands(root, work, options = {}) {
  const row = (reason) => {
    debug('workspace test command %s', reason);
    return evaluateReleaseCommands({ reason });
  };
  debug('checking workspace test commands');
  try {
    const commands = releaseSpecs(root);
    if (!commands.length) return row('no_workspace_test_example');
    if (commands.includes(null) || commands.length > 8) return row('unsupported_command');
    if (!options.modules) return row('missing_pnpm');
    const dir = resolve(options.modules, 'pnpm');
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    if (manifest.name !== 'pnpm' || manifest.version !== version) return row('wrong_pnpm');
    const observed = commands.map((spec) => exercise(join(dir, 'bin/pnpm.cjs'), work, spec));
    const rows = evaluateReleaseCommands({ commands: observed });
    debug('workspace test command %s', rows[0].status);
    return rows;
  } catch (error) {
    debug('workspace test unavailable %s', error.code ?? error.name);
    return row('unverified_workspace_test');
  }
}

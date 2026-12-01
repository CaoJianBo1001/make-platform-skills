import assert from 'node:assert/strict';
import { statSync } from 'node:fs';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';

const options = new Map(process.argv.slice(2).map((argument) => {
  const match = /^--(skill|dependencies)=(.+)$/.exec(argument);
  if (!match) throw new Error(`Unrecognized option: ${argument}`);
  return [match[1], resolve(match[2])];
}));
const dependencies = options.get('dependencies');
if (dependencies && !statSync(dependencies, { throwIfNoEntry: false })?.isDirectory()) {
  throw new Error(`Missing dependencies directory: ${dependencies}`);
}
const JSDOM = dependencies
  ? createRequire(join(dependencies, 'test-mobile-brand-switch.cjs'))('jsdom').JSDOM
  : undefined;
const skill = options.get('skill') ?? resolve(import.meta.dirname, '../skills/makeui');
const copy = await mkdtemp(join(tmpdir(), 'makeui mobile brand test '));
after(() => rm(copy, { recursive: true, force: true }));
await Promise.all([
  copyFile(join(skill, 'assets/record-page-patterns/mobile-brand-switch-acceptance.mjs'),
    join(copy, 'mobile-brand-switch-acceptance.mjs')),
  copyFile(join(skill, 'scripts/record-surface-acceptance.mjs'),
    join(copy, 'record-surface-acceptance.mjs')),
]);
const { assertMobileBrandSwitch } = await import(pathToFileURL(join(copy, 'mobile-brand-switch-acceptance.mjs')));

test('mobile theme guard loads from a standalone copy without external dependencies', () => {
  assert.equal(typeof assertMobileBrandSwitch, 'function');
});

const domOptions = {
  skip: dependencies ? false : 'Pass --dependencies=<directory with jsdom> to run the DOM regression suite',
};

const plans = [
  { design: 'A', primary: '#6d35a8', onPrimary: '#fff', link: '#55388c' },
  { design: 'B', primary: '#943211', onPrimary: '#fcf0de', link: '#aa4119' },
];

// DOM and CSSOM evidence for the helper. Rectangle substitutes do not test browser geometry.
function fixture(t, fault, portalEdge) {
  const { window } = new JSDOM(`<main><input value="新合同名称"><a href="/record">合同</a><button>保存</button></main>
    <aside><section role="dialog"><button>确定</button></section></aside>`);
  t.after(() => window.close());
  const { document } = window;
  const host = document.querySelector('main');
  const portal = document.querySelector('[role="dialog"]');
  const portalAncestor = portal.parentElement;
  const nodes = {
    host,
    action: host.querySelector('button'),
    link: host.querySelector('a'),
    field: host.querySelector('input'),
    portal,
    portalAction: portal.querySelector('button'),
  };
  const session = { recordId: 'record-1', selection: 'candidate-2', requests: 2 };
  const changes = [];
  let portalWidth = 390;
  for (const element of Object.values(nodes)) {
    element.style.fontSize = '16px';
    element.getBoundingClientRect = () => ({ x: 0, y: 0, width: element === portal ? portalWidth : 100, height: 44 });
  }
  if (fault === 'inline dialog') host.append(portal);
  const input = {
    plans,
    applyDesign(design) {
      changes.push(design);
      const plan = plans.find((entry) => entry.design === design);
      const primary = plan?.primary ?? '#2878f0';
      nodes.action.style.backgroundColor = primary;
      nodes.action.style.color = plan?.onPrimary ?? '#fff';
      // MobileFormActionBar paints its brand border with a one-pixel inset shadow.
      nodes.action.style.boxShadow = `inset 0px 0px 0px 1px ${plan?.primary ?? 'transparent'}`;
      nodes.link.style.color = plan?.link ?? '#2878f0';
      if (design !== 'B' || fault !== 'stale portal') nodes.portalAction.style.backgroundColor = primary;
      nodes.portalAction.style.color = plan?.onPrimary ?? '#fff';
      if (portalEdge === 'public') {
        // The released picker/date/confirm buttons use the same inset edge as the save button.
        // Use computed color first, as serialized by Chrome.
        const edge = plan ? window.getComputedStyle(nodes.action).backgroundColor : 'rgba(0, 0, 0, 0)';
        nodes.portalAction.style.boxShadow = `${edge} 0px 0px 0px 1px inset`;
      } else if (portalEdge === 'neutral') {
        nodes.portalAction.style.boxShadow = 'inset 0px 0px 0px 1px #888';
      }
      if (design === null && fault === 'default reset') {
        session.recordId = 'record-2';
        session.selection = 'candidate-1';
        session.requests += 1;
        nodes.field.value = '重挂后的值';
      }
      if ((fault === 'default remount' && design === null) || (fault === 'remount' && design === 'B')) {
        const replacement = nodes.portalAction.cloneNode(true);
        replacement.getBoundingClientRect = nodes.portalAction.getBoundingClientRect;
        nodes.portalAction.replaceWith(replacement);
        nodes.portalAction = replacement;
      }
      if (design !== 'B') return;
      if (fault === 'stale host action') nodes.action.style.backgroundColor = plans[0].primary;
      if (fault === 'stale link') nodes.link.style.color = plans[0].link;
      if (fault === 'changed typography') nodes.field.style.fontSize = '24px';
      if (fault === 'changed surface') nodes.portal.style.backgroundColor = '#000';
      if (fault === 'changed neutral text') nodes.portal.style.color = '#fff';
      if (fault === 'hidden portal ancestor') portalAncestor.style.opacity = '0';
      if (fault === 'filtered portal ancestor') portalAncestor.style.filter = 'blur(1px) opacity(0%)';
      if (fault === 'changed geometry') portalWidth += 30;
      if (fault === 'changed elevation') nodes.action.style.boxShadow = '0px 4px 8px #000';
      if (fault === 'stale save edge') nodes.action.style.boxShadow = `inset 0px 0px 0px 1px ${plans[0].primary}`;
      if (fault === 'stale portal edge') nodes.portalAction.style.boxShadow = `inset 0px 0px 0px 1px ${plans[0].primary}`;
      if (fault === 'thicker portal edge') nodes.portalAction.style.boxShadow = `inset 0px 0px 0px 2px ${primary}`;
      if (fault === 'multilayer portal shadow') {
        nodes.portalAction.style.boxShadow = `inset 0px 0px 0px 1px ${primary}, 0px 0px 2px rgba(0, 0, 0, 0.25)`;
      }
      if (fault === 'lost selection') session.selection = '';
      if (fault === 'lost draft') nodes.field.value = '';
      if (fault === 'changed record') session.recordId = 'record-2';
      if (fault === 'extra request') session.requests += 1;
    },
    readTargets: () => nodes,
    readSession: () => ({ ...session, draft: nodes.field.value }),
    settle() {},
  };
  return { input, changes };
}

test('checks default phone baseline and A → B → A using the same nodes', domOptions, async (t) => {
  const { input, changes } = fixture(t);
  await assertMobileBrandSwitch(input);
  assert.deepEqual(changes, [null, 'A', 'B', 'A']);
});

test('accepts released 1px brand edges on both save and portal confirm throughout A → B → A', domOptions, async (t) => {
  const { input, changes } = fixture(t, undefined, 'public');
  await assertMobileBrandSwitch(input);
  assert.deepEqual(changes, [null, 'A', 'B', 'A']);
});

test('keeps a fixed neutral 1px edge on a custom confirmation button', domOptions, async (t) => {
  await assertMobileBrandSwitch(fixture(t, undefined, 'neutral').input);
});

const regressions = [
  ['default reset', /默认.*recordId/],
  ['default remount', /默认.*portalAction.*重新挂载/],
  ['stale host action', /B.*action.*backgroundColor/],
  ['stale link', /B.*link.*color/],
  ['stale portal', /B.*portalAction.*backgroundColor/],
  ['changed typography', /B.*field.*fontSize/],
  ['changed surface', /B.*portal.*backgroundColor/],
  ['changed neutral text', /B.*portal.*color/],
  ['hidden portal ancestor', /portal.*可见/],
  ['filtered portal ancestor', /portal.*可见/],
  ['changed geometry', /B.*portal.*width/],
  ['changed elevation', /B.*action.*boxShadow/],
  ['stale save edge', /B.*action.*boxShadow/],
  ['stale portal edge', /B.*portalAction.*boxShadow/, 'public'],
  ['thicker portal edge', /B.*portalAction.*boxShadow/, 'public'],
  ['multilayer portal shadow', /B.*portalAction.*boxShadow/, 'public'],
  ['lost selection', /B.*selection/],
  ['lost draft', /B.*draft/],
  ['changed record', /B.*recordId/],
  ['extra request', /B.*requests/],
  ['remount', /B.*portalAction.*重新挂载/],
  ['inline dialog', /portal.*宿主.*之外/],
];
for (const [fault, message, portalEdge] of regressions) {
  test(`rejects ${fault}`, domOptions, async (t) => {
    await assert.rejects(assertMobileBrandSwitch(fixture(t, fault, portalEdge).input), message);
  });
}

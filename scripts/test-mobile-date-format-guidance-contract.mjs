import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assertDateFieldDisplay } from '../skills/makeui/scripts/date-field-acceptance.mjs';

// 默认检查随包指导；维护者可用已安装的正式产物核验已知 0.1.16 行为：
// node scripts/test-mobile-date-format-guidance-contract.mjs --package016=<package-root>
const arguments_ = process.argv.slice(2);
assert.ok(arguments_.length <= 1 && arguments_.every(value => value.startsWith('--package016=') && value.length > '--package016='.length),
  'Usage: node scripts/test-mobile-date-format-guidance-contract.mjs [--package016=<package-root>]');
const packageRoot = arguments_[0] ? path.resolve(arguments_[0].slice('--package016='.length)) : undefined;
const makeuiRoot = fileURLToPath(new URL('../skills/makeui/', import.meta.url));
const guide = fs.readFileSync(path.join(makeuiRoot, 'references/mobile-form-controls.md'), 'utf8');

test('手机日期指导明确正式0.1.16没有format参数，秒列开关不证明格式支持', () => {
  assert.match(guide, /0\.1\.16[\s\S]{0,180}没有\s*`format`/);
  assert.match(guide, /`withTime`[\s\S]{0,60}`seconds`[\s\S]{0,100}不代表[\s\S]{0,40}format/);
});

test('当前正式基线列明日期格式能力，斜杠与非补零月份均为缺口', () => {
  for (const text of [
    '| Date | `yyyy-MM-dd` |',
    '| Date | `yyyy/MM/dd` |',
    '| Date | `yyyy-M-dd` |',
    '| Date | `yyyy/M/dd` |',
    '| DateTime | `yyyy-MM-dd HH:mm:ss` |',
    '| DateTime | `yyyy/MM/dd HH:mm:ss` |',
    '| 已有宿主分钟兼容 | `yyyy-MM-dd HH:mm` |',
    '| 已有宿主分钟兼容 | `yyyy/MM/dd HH:mm` |',
  ]) assert.ok(guide.includes(text), `缺少明确格式能力行：${text}`);
  for (const format of ['yyyy/MM/dd', 'yyyy-M-dd', 'yyyy/M/dd', 'yyyy/MM/dd HH:mm:ss', 'yyyy/MM/dd HH:mm']) {
    const row = guide.split('\n').find(line => line.includes(`| \`${format}\` |`));
    assert.match(row, /package blocker/);
  }
});

test('格式能力缺口只暂停相关编辑提交，保留统一Sheet、原值及列表详情的宿主格式展示', () => {
  assert.match(guide, /依赖[\s\S]{0,35}不支持格式[\s\S]{0,50}编辑[\s\S]{0,30}提交[\s\S]{0,70}保留[\s\S]{0,20}原值/);
  assert.match(guide, /列表[\s\S]{0,20}只读详情[\s\S]{0,70}宿主[\s\S]{0,35}display adapter[\s\S]{0,40}format/);
  assert.match(guide, /统一手机控件[\s\S]{0,35}底部 Sheet/);
  assert.match(guide, /不[\s\S]{0,15}复制[\s\S]{0,20}组件[\s\S]{0,35}私有[\s\S]{0,25}桌面控件/);
});

test('复用现有安装产物表面守卫并独立验真实日期文字，不把表面通过当格式通过', () => {
  assert.match(guide, /verify-mobile-package-surface\.mjs/);
  assert.match(guide, /date-field-acceptance\.mjs/);
  assert.match(guide, /表面[\s\S]{0,25}通过[\s\S]{0,35}不代表[\s\S]{0,25}format/);
  assert.match(guide, /真实[\s\S]{0,25}触发器[\s\S]{0,65}列表[\s\S]{0,25}详情/);
});

test('已知限制绑定当前正式版本，后续升级按实际产物和字段行为重新验证', () => {
  assert.match(guide, /后续[\s\S]{0,20}版本[\s\S]{0,90}实际安装产物[\s\S]{0,70}真实字段[\s\S]{0,30}验证/);
});

if (packageRoot) {
  const manifest = JSON.parse(fs.readFileSync(path.join(packageRoot, 'package.json'), 'utf8'));
  assert.equal(manifest.name, '@qfei-design/make-app-mobile');
  assert.equal(manifest.version, '0.1.16', '此产物探针只核验当前已知0.1.16基线；新版须按实际能力单独复核');
  const requireFromPackage = createRequire(path.join(packageRoot, 'package.json'));
  const React = requireFromPackage('react');
  const { renderToStaticMarkup } = requireFromPackage('react-dom/server');
  const exported = manifest.exports?.['./pickers'];
  const entry = typeof exported === 'string' ? exported : exported?.import;
  assert.ok(typeof entry === 'string' && entry.startsWith('./'), '缺少公开/pickers导出');
  const pickersPath = path.resolve(packageRoot, entry);
  assert.ok(pickersPath.startsWith(`${packageRoot}${path.sep}`), '公开入口必须位于包目录内');
  const { MobileDateField, MobileDateTimeField } = await import(pathToFileURL(pickersPath).href);
  const cases = [
    { caseId: 'date-dash', component: MobileDateField, value: '2026-02-27', expected: '2026-02-27', supported: true },
    { caseId: 'date-slash', component: MobileDateField, value: '2026/02/27', expected: '2026-02-27', supported: false },
    { caseId: 'date-dash-single-month', component: MobileDateField, value: '2026-02-27', expected: '2026-02-27', supported: false },
    { caseId: 'date-slash-single-month', component: MobileDateField, value: '2026-02-27', expected: '2026-02-27', supported: false },
    { caseId: 'datetime-dash-seconds', component: MobileDateTimeField, value: '2026-02-27 15:08:05', seconds: true, expected: '2026-02-27 15:08:05', supported: true },
    { caseId: 'datetime-slash-seconds', component: MobileDateTimeField, value: '2026/02/27 15:08:05', seconds: true, expected: '2026-02-27 15:08:05', supported: false },
    { caseId: 'datetime-dash-minutes', component: MobileDateTimeField, value: '2026-02-27 15:08:05', seconds: false, expected: '2026-02-27 15:08', supported: true },
    { caseId: 'datetime-slash-minutes', component: MobileDateTimeField, value: '2026/02/27 15:08:05', seconds: false, expected: '2026-02-27 15:08', supported: false },
  ];
  for (const sample of cases) {
    test(`正式0.1.16真实日期触发器：${sample.caseId}`, () => {
      const html = renderToStaticMarkup(React.createElement(sample.component, {
        fieldName: '日期能力验收', value: sample.value, seconds: sample.seconds,
      }));
      const actualText = html.match(/<span(?:\s[^>]*)?>([^<]*)<\/span>/)?.[1];
      assert.equal(actualText, sample.expected);
      const verify = () => assertDateFieldDisplay({ caseId: sample.caseId, actualText });
      if (sample.supported) assert.doesNotThrow(verify);
      else assert.throws(verify, /format/);
    });
  }
}

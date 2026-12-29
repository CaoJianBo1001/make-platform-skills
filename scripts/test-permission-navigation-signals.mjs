import { mixed } from '../skills/make-app-permission/scripts/fixtures/permission-audit-sources.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { navigationEvidence, navigationGate } from '../skills/make-app-permission/scripts/permission-navigation-signals.mjs';

const gate = 'canUseEntityOperation(access, item.entityKey, META_ENTITY_READ)';
const file = '/app/Page.tsx', wrapperFile = '/app/ObjectListViews.tsx';
const wrapper = `export function DesktopObjectListView({ objects }: Props) {
  const navigation = <ObjectNavigation items={objects} />;
  return <Layout>{navigation}</Layout>;
}`;
const entry = (source, name = file) => ({ file: name, source });
const page = (condition = gate) => `import { DesktopObjectListView } from './ObjectListViews';
function Page() {
 const filtered = objects.filter(item => ${condition});
 return <DesktopObjectListView objects={filtered} />;
}`;

for (const [label, condition, allowed] of [
  ['required gate', gate, true],
  ['conjunction', `(${gate}) && ready`, true],
  ['guarded alternatives', `(${gate} && ready) || (${gate} && cached)`, true],
  ['OR true', `${gate} || true`, false],
  ['negated', `!${gate}`, false],
  ['fallback', `${gate} ? true : cached`, false],
  ['wrong entity', gate.replace('item.entityKey', 'other.entityKey'), false],
  ['record read', gate.replace('META_ENTITY_READ', 'DATA_RECORD_READ'), false],
]) test(`imported wrapper: ${label}`, () => {
  assert.equal(navigationGate([entry(page(condition)), entry(wrapper, wrapperFile)]), allowed);
});

for (const [label, changePage, changeWrapper] of [
  ['unused filtered collection', s => s.replace('objects={filtered}', 'objects={objects}'), s => s],
  ['unused wrapper navigation', s => s, s => s.replace('return <Layout>{navigation}</Layout>;', 'return <ObjectNavigation items={rawObjects} />;')],
  ['wrapper renders filtered and raw collections', s => s, s => s.replace('{navigation}</Layout>', '{navigation}<ObjectNavigation items={rawObjects} /></Layout>')],
  ['wrapper has an unproved spread navigation', s => s, s => s.replace('{navigation}</Layout>', '{navigation}<ObjectNavigation {...rest} /></Layout>')],
  ['function-valued slot is not a rendered JSX value', s => s, s => s.replace('const navigation =', 'const navigation = () =>')],
  ['wrapper forwards raw collection', s => s, s => s.replace('items={objects}', 'items={allObjects}')],
  ['unrelated import', s => s.replace("'./ObjectListViews'", "'./OtherViews'"), s => s],
  ['same-named collection in other function', s => s.replace('return <Desktop', '} function Other() { return <Desktop'), s => s],
  ['mutated collection', s => s.replace('return <Desktop', 'filtered.push(hidden); return <Desktop'), s => s],
  ['wrapper mutates input', s => s, s => s.replace('const navigation', 'objects.push(hidden); const navigation')],
  ['spread can overwrite prop', s => s.replace('objects={filtered}', 'objects={filtered} {...rest}'), s => s],
  ['overwritten wrapper prop', s => s, s => s.replace('items={objects}', 'items={objects} {...rest}')],
  ['shadowed collection', s => s.replace('return <Desktop', 'function Inner(filtered) { return <Desktop').replace('/>;\n}', '/>; }\n}'), s => s],
  ['shadowed arrow parameter', s => s.replace('return <Desktop', 'return values.map(filtered => <Desktop').replace('/>;\n}', '/>);\n}'), s => s],
  ['wrapper nested parameter', s => s, s => s.replace('const navigation =', 'function Inner(objects) { return').replace('return <Layout>{navigation}</Layout>;', '} return <Inner objects={rawObjects} />;')],
  ['wrapper arrow parameter', s => s, s => s.replace('const navigation =', 'const navigation = values.map(objects =>').replace('/>;', '/>);')],
]) test(label, () => assert.equal(navigationGate([entry(changePage(page())), entry(changeWrapper(wrapper), wrapperFile)]), false));

test('collection aliases are outside the bounded recognizer, including later source mutation', () => {
  for (const mutation of ['', 'filtered.push(hidden);']) {
    const input = page().replace('return <Desktop', `const alias = filtered; ${mutation} return <Desktop`).replace('objects={filtered}', 'objects={alias}');
    assert.equal(navigationGate([entry(input), entry(wrapper, wrapperFile)]), false);
  }
});

test('a returned navigation component can receive the prop directly', () => {
  const direct = 'export function DesktopObjectListView({ objects }: Props) { return <ObjectNavigation items={objects} />; }';
  assert.equal(navigationGate([entry(page()), entry(direct, wrapperFile)]), true);
});

test('identity menus and menu icons are not business entity collections', () => {
  const layout = wrapper.replace('{navigation}</Layout>', '{navigation}<Menu /><CurrentUserMenu /></Layout>');
  assert.equal(navigationGate([entry(page()), entry(layout, wrapperFile)]), true);
});

test('destructured prop alias is forwarded', () => {
  assert.equal(navigationGate([entry(page()), entry(wrapper.replace('{ objects }', '{ objects: entries }').replace('items={objects}', 'items={entries}'), wrapperFile)]), true);
});

test('multiline filter with trailing comma forwards to the imported wrapper', () => {
  const input = page().replace(`item => ${gate}`, `(item) =>\n ${gate} && schemaHasEntity(schema, item.entityKey),\n`);
  assert.equal(navigationGate([entry(input), entry(wrapper, wrapperFile)]), true);
});

test('unimported same-name wrappers and inert text cannot establish a gate', () => {
  assert.equal(navigationGate([entry(page().replace(/import[^;]+;/, '')), entry(wrapper, wrapperFile)]), false);
  assert.equal(navigationGate([entry(`const text = ${JSON.stringify(page() + wrapper)};`)]), false);
});

test('another file cannot supply a same-named gate variable', () => {
  assert.equal(navigationGate([entry('const canViewEntity = canUseEntityOperation(access, object.entityKey, META_ENTITY_READ);'), entry('<ObjectNavigation visible={canViewEntity} />', wrapperFile)]), false);
});

test('direct visible gates use the full boolean condition', () => {
  for (const [expression, expected] of [['allowed', true], ['allowed && ready', true], ['allowed || true', false], ['!allowed', false]]) {
    assert.equal(navigationGate([entry(`const allowed = canUseEntityOperation(access, object.entityKey, 'meta.entity.read'); <ObjectNavigation visible={${expression}} />`)]), expected);
  }
});

test('unused direct or wrapped JSX cannot authorize the rendered raw menu', () => {
  for (const component of ['ObjectNavigation', 'DesktopObjectListView']) {
    const source = page().replace('return <DesktopObjectListView objects={filtered} />;',
      `const unused = <${component} objects={filtered} />; return <ObjectNavigation items={objects} />;`);
    assert.equal(navigationGate([entry(source), entry(wrapper, wrapperFile)]), false);
  }
});

test('a safe direct menu cannot hide a raw sibling in the same rendered surface', () => {
  const source = `function Page() { const filtered = objects.filter(item => ${gate});
    return <><ObjectNavigation items={filtered} /><ObjectNavigation items={objects} /></>; }`;
  assert.equal(navigationGate([entry(source)]), false);
});

test('returned conditional JSX slots preserve the collection proof', () => {
  const source = page().replace('return <DesktopObjectListView objects={filtered} />;',
    'const view = compact ? <div /> : <DesktopObjectListView objects={filtered} />; return <Layout>{view}</Layout>;');
  assert.equal(navigationGate([entry(source), entry(wrapper, wrapperFile)]), true);
});

test('existing direct navigation in an arrow component remains recognized', () => {
  const source = `const Page = () => { const filtered = objects.filter(item => ${gate});
    return <ObjectNavigation items={filtered} />; };`;
  assert.equal(navigationGate([entry(source)]), true);
});

test('固定入口和对象混排，要求对象标识、Schema、元数据授权及两端渲染用同一来源', () => {
  assert.ok(navigationGate([entry(mixed)]));
  for (const [before,after] of [
    ['meta.entity.read','data.record.read'],['item.entity,','other.entity,'],
    ['x.key === item.entity','x.key === other.entity'],['!item.entity','true'],
    ['item.entity ||','item.entity || bypass ||'],['&& canUse','|| canUse'],
    [",entity:'job'",''],["/objects/job","/objects/other"],["key:'/'","key:'/objects/other'"],
    ['...(manager','...unsafe, ...(manager'],['entries.map','raw.map'],['row.key','raw.key'],
    ['items={entries}','items={raw}'],['return <>','entries.push(raw);return <>'],
  ]) {
    assert.ok(mixed.includes(before));
    assert.equal(navigationGate([entry(mixed.replace(before,after))]),false,before);
  }
});

test('计数、隐藏菜单或可见布尔值不能为未验证的实际菜单列表作证', () => {
  for (const props of ['entities={filtered} menuItems={raw}', 'visible={allowed} items={raw}']) {
    const code = 'function Shell(){ const filtered=items.filter(item=>' + gate + '); const allowed='
      + gate + '; return <ObjectNavigation ' + props + '/>; }';
    assert.equal(navigationGate([entry(code)]), false, props);
  }
});

test('核对最终链接，使用不同的路径前缀仍须同一对象', () => {
  const other = mixed.replace('/objects/job','/catalog/job');
  assert.ok(navigationGate([entry(other)]));
  for (const source of [
    other.replace('/catalog/job','/catalog/other'),
    other.replace('to={row.key}', 'to={row.key} to="/catalog/other"'),
    other.replace('to={row.key}', 'to={row.key} {...props}'),
    other.replace('to={row.key}', 'to={row.key} to={other}'),
  ]) assert.equal(navigationGate([entry(source)]), false, source);
});

test('跨文件转发时检查每一个消费的集合和解构别名', () => {
  const forward = wrapper.replace('{ objects }','{ objects: rows, links: options }')
    .replace('items={objects}', 'entities={rows} items={options}');
  const input = page().replace('objects={filtered}', 'objects={filtered} links={filtered}');
  const pass = (source, impl = forward) => navigationGate([entry(source),entry(impl,wrapperFile)]);
  assert.equal(pass(input), true);
  assert.equal(pass(input.replace('links={filtered}', 'links={raw}')), false);
  assert.equal(pass(input.replace('objects={filtered}', 'objects={raw}')), false);
  assert.equal(pass(input,forward.replace('items={options}', 'items={options} {...rest}')), false);
  assert.equal(pass(input,forward.replace('items={options}', 'items={unknown}')), false);
});

test('独立页面和多个调用方不能互相借用菜单授权', () => {
  const good = page();
  const second = good.slice(good.indexOf('function Page')).replace('Page','AnotherPage');
  const raw = second.replace('objects={filtered}', 'objects={unfiltered}');
  const navigation = source => navigationGate([entry(source), entry(wrapper, wrapperFile)]);
  assert.ok(navigation(good + second));
  assert.equal(navigation(good + raw), false);
  assert.equal(navigation(good + 'function Other(){ return <ObjectNavigation items={raw} />; }'), false);
  assert.equal(navigation(good + 'function Other(){ return <ObjectNavigation items={raw} {...props}/>; }'), false);
});

test('组件内构造的菜单按实际消费位置诊断，不将隐藏菜单的外壳调用判为未授权入口', () => {
  const shell = entry(`export function Frame({pending = false, compact}) {
    const links = [{key:'/list'}];
    return !pending && (compact
      ? <Menu items={links}/>
      : <Sidebar items={links}/>);
  }`, wrapperFile);
  const callers = entry(`import {Frame, Frame as Layout} from './ObjectListViews';
    function View({waiting}) { return waiting
      ? <Frame pending/>
      : <Layout/>; }`);
  for (const entries of [[callers, shell], [shell, callers]]) {
    const result = navigationEvidence(entries);
    assert.equal(result.verified, false);
    assert.deepEqual(result.missingGates, [4,5].map(line => ({file: wrapperFile, line})));
  }
});

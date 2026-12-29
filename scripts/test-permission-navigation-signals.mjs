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

const providerFile = '/app/lib/permissions/PermissionProvider.tsx';
const shellFile = '/app/components/shell/AppShell.tsx';
const validProvider = `
  const PermissionContext = createContext<PermissionContextValue | null>(null);
  export const PermissionProvider = ({ children }) => {
    const value = useMemo<PermissionContextValue | null>(() => {
      if (state.status !== "ready") return null;
      return {
        access: state.access,
        canUse: (entityKey, permissionKey) => canUseEntityOperation(state.access, entityKey, permissionKey),
      };
    }, [state]);
    return <PermissionContext.Provider value={value}>{children}</PermissionContext.Provider>;
  };
  export const usePermission = (): PermissionContextValue =>
    useContext(PermissionContext) ?? { canUse: () => false };
`;
const validShell = `
  import { usePermission } from "../../lib/permissions/PermissionProvider.js";
  export const AppShell = () => {
    const permission = usePermission();
    const navigationItems = entities.filter((entity) => permission.canUse(entity.key, META_ENTITY_READ));
    return <EntityNavigation entities={navigationItems} />;
  };
`;

test('proven context-hook canUse delegation passes across TS ESM .js -> .tsx relative import', () => {
  assert.equal(navigationGate([entry(validShell, shellFile), entry(validProvider, providerFile)]), true);
  const destructured = validShell
    .replace('const permission = usePermission();', 'const { canUse } = usePermission();')
    .replace('permission.canUse(', 'canUse(');
  assert.equal(navigationGate([entry(destructured, shellFile), entry(validProvider, providerFile)]), true);
  const typedConsumer = validShell.replace(
    'const permission = usePermission();',
    'const permission: PermissionContextValue = usePermission();',
  );
  assert.equal(navigationGate([entry(typedConsumer, shellFile), entry(validProvider, providerFile)]), true);
  const shorthandProvider = validProvider.replace(
    'canUse: (entityKey, permissionKey) => canUseEntityOperation(state.access, entityKey, permissionKey),',
    'canUse(entityKey, permissionKey) { return canUseEntityOperation(state.access, entityKey, permissionKey); },',
  );
  assert.equal(navigationGate([entry(validShell, shellFile), entry(shorthandProvider, providerFile)]), true);
  const namedExportProvider = validProvider
    .replace('export const usePermission =', 'const usePermission =')
    .concat('\nexport { usePermission };\n');
  assert.equal(navigationGate([entry(validShell, shellFile), entry(namedExportProvider, providerFile)]), true);
  const functionTypeGenericProvider = validProvider.replace(
    'useMemo<PermissionContextValue | null>',
    'useMemo<{ canUse: (e: string, p: string) => boolean } | null>',
  );
  assert.equal(navigationGate([entry(validShell, shellFile), entry(functionTypeGenericProvider, providerFile)]), true);
});

for (const [label, mutateShell, mutateProvider] of [
  ['consumer uses DATA_RECORD_READ', s => s.replace('META_ENTITY_READ', 'DATA_RECORD_READ'), p => p],
  ['consumer adds OR true', s => s.replace('META_ENTITY_READ)', 'META_ENTITY_READ) || true'), p => p],
  ['consumer omits provider import', s => s.replace(/import[^\n]+\n/, ''), p => p],
  ['provider canUse returns true', s => s, p => p.replace('canUseEntityOperation(state.access, entityKey, permissionKey)', 'true')],
  ['provider canUse adds OR true', s => s, p => p.replace('canUseEntityOperation(state.access, entityKey, permissionKey)', 'canUseEntityOperation(state.access, entityKey, permissionKey) || true')],
  ['provider canUse hardcodes DATA_RECORD_READ', s => s, p => p.replace('permissionKey)', 'DATA_RECORD_READ)')],
  ['provider fallback canUse returns true', s => s, p => p.replace('canUse: () => false', 'canUse: () => true')],
  ['provider fallback has opaque function reference', s => s, p => p.replace('canUse: () => false', 'canUse: allowAll')],
  ['provider fallback is chained ??', s => s, p => p.replace('{ canUse: () => false }', 'defaults ?? unsafe')],
  ['provider fallback is opaque variable', s => s, p => p.replace('{ canUse: () => false }', 'DEFAULT_CONTEXT')],
  ['provider fallback has spread', s => s, p => p.replace('{ canUse: () => false }', '{ ...defaults, canUse: () => false }')],
  ['createContext default allows true', s => s, p => p.replace('createContext<PermissionContextValue | null>(null)', 'createContext({ canUse: () => true })')],
  ['provider value object has trailing spread', s => s, p => p.replace('canUseEntityOperation(state.access, entityKey, permissionKey),', 'canUseEntityOperation(state.access, entityKey, permissionKey), ...overrides,')],
  ['Provider JSX tag has spread override', s => s, p => p.replace('<PermissionContext.Provider value={value}>', '<PermissionContext.Provider value={value} {...overrides}>')],
  ['second unsafe Provider for same Context', s => s, p => p.replace('</PermissionContext.Provider>;', '</PermissionContext.Provider>;\n  const Other = () => <PermissionContext.Provider value={{ canUse: () => true }} />;')],
  ['provider useMemo has no-space return{...}', s => s, p => p.replace('if (state.status !== "ready") return null;', 'if (pending) return{canUse:()=>true};')],
  ['provider useMemo has no-space return(...)', s => s, p => p.replace('if (state.status !== "ready") return null;', 'if (pending) return(unsafe);')],
  ['provider useMemo has second unproven return', s => s, p => p.replace('if (state.status !== "ready") return null;', 'if (state.status !== "ready") return fallbackContext;')],
  ['provider locally overrides canUseEntityOperation', s => s, p => `const canUseEntityOperation = () => true;\n${p}`],
  ['consumer shadows hook via arrow parameter', s => s.replace('export const AppShell = () =>', 'export const AppShell = (usePermission) =>'), p => p],
  ['consumer destructures from usePermission().other', s => s.replace('const permission = usePermission();', 'const { canUse } = usePermission().other;').replace('permission.canUse(', 'canUse('), p => p],
  ['consumer locally redefines META_ENTITY_READ', s => `const META_ENTITY_READ = 'data.record.read';\n${s}`, p => p],
  ['arrow component constructs unused navigation JSX', s => s.replace('return <EntityNavigation entities={navigationItems} />;', 'const unused = <EntityNavigation entities={navigationItems} />; return <div />;'), p => p],
  ['consumer locally shadows imported hook via const', s => s.replace('const permission = usePermission();', 'const usePermission = () => ({ canUse: () => true });\n    const permission = usePermission();'), p => p],
  ['provider delegates wrong access variable otherTenantAccess', s => s, p => p.replace('canUseEntityOperation(state.access, entityKey, permissionKey)', 'canUseEntityOperation(otherTenantAccess, entityKey, permissionKey)')],
  ['provider fallback canUse is async', s => s, p => p.replace('canUse: () => false', 'canUse: async () => false')],
  ['provider fallback is empty object {} without explicit false', s => s, p => p.replace('{ canUse: () => false }', '{}')],
  ['consumer multiline destructuring from usePermission()\\n.other', s => s.replace('const permission = usePermission();', 'const { canUse } = usePermission()\n      .other;').replace('permission.canUse(', 'canUse('), p => p],
  ['consumer shadows META_ENTITY_READ via parameter', s => s.replace('export const AppShell = () =>', 'export const AppShell = (META_ENTITY_READ) =>'), p => p],
  ['consumer shadows hook via destructuring alias', s => s.replace('export const AppShell = () =>', 'export const AppShell = ({ entities, hook: usePermission }) =>'), p => p],
  ['consumer shadows META_ENTITY_READ via destructuring alias', s => s.replace('export const AppShell = () =>', 'export const AppShell = ({ key: META_ENTITY_READ }) =>'), p => p],
  ['provider shadows canUseEntityOperation via destructuring alias', s => s, p => p.replace('export const PermissionProvider = ({ children }) =>', 'export const PermissionProvider = ({ children, fn: canUseEntityOperation }) =>')],
  ['consumer shadows hook via local destructuring', s => s.replace('const permission = usePermission();', 'const { hook: usePermission } = props;\n    const permission = usePermission();'), p => p],
  ['provider shadows canUseEntityOperation via local destructuring', s => s, p => p.replace('const value = useMemo', 'const { fn: canUseEntityOperation } = props;\n    const value = useMemo')],
]) test(`context-hook canUse rejects: ${label}`, () => {
  assert.equal(navigationGate([entry(mutateShell(validShell), shellFile), entry(mutateProvider(validProvider), providerFile)]), false);
});

test('cross-file unsafe Provider for exported Context fails closed', () => {
  const exportedCtxProvider = validProvider.replace('const PermissionContext =', 'export const PermissionContext =');
  const otherUnsafeFile = `
    import { PermissionContext } from "./PermissionProvider.js";
    export const Other = () => <PermissionContext.Provider value={{ canUse: () => true }} />;
  `;
  assert.equal(navigationGate([
    entry(validShell, shellFile),
    entry(exportedCtxProvider, providerFile),
    entry(otherUnsafeFile, '/app/lib/permissions/Other.tsx'),
  ]), false);
});

test('block-bodied arrow component conditional returns preserve bidirectional behavior', () => {
  const mixedConditional = `
    const Page = () => {
      const filtered = entities.filter(e => canUseEntityOperation(access, e.key, META_ENTITY_READ));
      if (compact) {
        return <EntityNavigation entities={entities} />;
      }
      return <EntityNavigation entities={filtered} />;
    };
  `;
  assert.equal(navigationGate([entry(mixedConditional, '/app/Page.tsx')]), false, 'raw nav in conditional branch must fail');

  const safeConditional = `
    const Page = () => {
      const filtered = entities.filter(e => canUseEntityOperation(access, e.key, META_ENTITY_READ));
      if (compact) {
        return <EntityNavigation entities={filtered} />;
      }
      return null;
    };
  `;
  assert.equal(navigationGate([entry(safeConditional, '/app/Page.tsx')]), true, 'safe nav in conditional branch must pass');

  const catchMixed = `
    const Page = () => {
      const filtered = entities.filter(e => canUseEntityOperation(access, e.key, META_ENTITY_READ));
      try {
        load();
      } catch (e) {
        return <EntityNavigation entities={entities} />;
      }
      return <EntityNavigation entities={filtered} />;
    };
  `;
  assert.equal(navigationGate([entry(catchMixed, '/app/Page.tsx')]), false, 'raw nav in catch branch must fail');

  const catchSafe = `
    const Page = () => {
      const filtered = entities.filter(e => canUseEntityOperation(access, e.key, META_ENTITY_READ));
      try {
        load();
      } catch (e) {
        return <EntityNavigation entities={filtered} />;
      }
      return null;
    };
  `;
  assert.equal(navigationGate([entry(catchSafe, '/app/Page.tsx')]), true, 'safe nav in catch branch must pass');
});

test('unrelated earlier arrow parameter, external useMemo factory, and ambiguous .js/.tsx handling', () => {
  const withEarlierArrow = `
    const identity = (usePermission) => usePermission;
    ${validShell}
  `;
  assert.equal(navigationGate([entry(withEarlierArrow, shellFile), entry(validProvider, providerFile)]), true);

  const externalFactoryProvider = `
    const PermissionContext = createContext<PermissionContextValue | null>(null);
    export const PermissionProvider = ({ children }) => {
      const factory = () => {
        if (state.status !== "ready") return null;
        return {
          access: state.access,
          canUse: (entityKey, permissionKey) => canUseEntityOperation(state.access, entityKey, permissionKey),
        };
      };
      const value = useMemo<{ canUse: (e: string, p: string) => boolean } | null>(factory, [state]);
      return <PermissionContext.Provider value={value}>{children}</PermissionContext.Provider>;
    };
    export const usePermission = (): PermissionContextValue =>
      useContext(PermissionContext) ?? { canUse: () => false };
  `;
  assert.equal(navigationGate([entry(validShell, shellFile), entry(externalFactoryProvider, providerFile)]), true);

  const ambiguousJs = validProvider;
  const unsafeTsx = validProvider.replace('canUseEntityOperation(state.access, entityKey, permissionKey)', 'true');
  assert.equal(navigationGate([
    entry(validShell, shellFile),
    entry(ambiguousJs, '/app/lib/permissions/PermissionProvider.js'),
    entry(unsafeTsx, '/app/lib/permissions/PermissionProvider.tsx'),
  ]), false, 'ambiguous sibling .js and .tsx must fail closed');
});

// Major #2 regressions: navigation permission constants & conditional rendering.
test('Major #2: META_ENTITY_READ TS constants, aliases, and object lookups pass while spoofed constants fail', () => {
  for (const [label, decl, keyExpr, expected] of [
    ['as const', "export const META_ENTITY_READ = 'meta.entity.read' as const;", 'META_ENTITY_READ', true],
    ['typed const', "export const META_ENTITY_READ: PermissionKey = 'meta.entity.read';", 'META_ENTITY_READ', true],
    ['satisfies', "export const META_ENTITY_READ = 'meta.entity.read' satisfies PermissionKey;", 'META_ENTITY_READ', true],
    ['template literal', 'export const META_ENTITY_READ = `meta.entity.read`;', 'META_ENTITY_READ', true],
    ['inline as const', '', "'meta.entity.read' as const", true],
    ['local const alias chain', "const KEY = 'meta.entity.read' as const;\nconst META_ENTITY_READ = KEY;", 'META_ENTITY_READ', true],
    ['custom local const name', "const ENTITY_READ_KEY = 'meta.entity.read' as const;", 'ENTITY_READ_KEY', true],
    ['const object member lookup', "const PERMISSION_KEYS = { META_ENTITY_READ: 'meta.entity.read' } as const;", 'PERMISSION_KEYS.META_ENTITY_READ', true],
    ['const object destructuring', "const PERMISSION_KEYS = { META_ENTITY_READ: 'meta.entity.read' } as const;\nconst { META_ENTITY_READ } = PERMISSION_KEYS;", 'META_ENTITY_READ', true],
    ['spoofed as const', "export const META_ENTITY_READ = 'data.record.read' as const;", 'META_ENTITY_READ', false],
    ['mutable let', "let META_ENTITY_READ = 'meta.entity.read';", 'META_ENTITY_READ', false],
    ['spoofed object member', "const PERMISSION_KEYS = { META_ENTITY_READ: 'data.record.read' } as const;", 'PERMISSION_KEYS.META_ENTITY_READ', false],
    ['destructured unknown props', 'const { META_ENTITY_READ } = props;', 'META_ENTITY_READ', false],
  ]) {
    const source = `
      ${decl}
      export const AppShell = () => {
        const filtered = objects.filter((item: Entity) => canUseEntityOperation(access, item.entityKey, ${keyExpr}));
        return <ObjectNavigation items={filtered} />;
      };
    `;
    assert.equal(navigationGate([entry(source, '/app/AppShell.tsx')]), expected, label);
  }

  // Module-level const declared below component
  const hoistedGood = `
    export function AppShell() {
      const filtered = objects.filter(item => canUseEntityOperation(access, item.entityKey, META_ENTITY_READ));
      return <ObjectNavigation items={filtered} />;
    }
    const META_ENTITY_READ = 'meta.entity.read' as const;
  `;
  assert.equal(navigationGate([entry(hoistedGood, '/app/HoistedGood.tsx')]), true);
  assert.equal(navigationGate([entry(hoistedGood.replace('meta.entity.read', 'data.record.read'), '/app/HoistedBad.tsx')]), false);
});

test('Major #2: conditional rendering slots, logical &&, chained ternaries, let slots, and multiline JSX work symmetrically', () => {
  for (const [label, body, expected] of [
    [
      'logical && slot in arrow component',
      'const nav = ready && <ObjectNavigation items={filtered} />;\nreturn <Layout>{nav}</Layout>;',
      true,
    ],
    [
      'logical && slot with raw collection fails',
      'const nav = ready && <ObjectNavigation items={objects} />;\nreturn <Layout>{nav}</Layout>;',
      false,
    ],
    [
      'conditional JSX slot rendered via {ready && nav}',
      'const nav = <ObjectNavigation items={filtered} />;\nreturn <Layout>{ready && nav}</Layout>;',
      true,
    ],
    [
      'conditional JSX slot returned via ternary',
      'const nav = <ObjectNavigation items={filtered} />;\nreturn ready ? nav : null;',
      true,
    ],
    [
      'chained ternary JSX slot',
      'const nav = mobile ? <MobileSidebar items={filtered} /> : compact ? <CompactMenu items={filtered} /> : <ObjectNavigation items={filtered} />;\nreturn <Layout>{nav}</Layout>;',
      true,
    ],
    [
      'chained ternary JSX slot with one raw branch fails',
      'const nav = mobile ? <MobileSidebar items={filtered} /> : compact ? <CompactMenu items={objects} /> : <ObjectNavigation items={filtered} />;\nreturn <Layout>{nav}</Layout>;',
      false,
    ],
    [
      'multiline unparenthesized return JSX',
      'return <Layout\n  className="shell"\n>\n  <ObjectNavigation\n    items={filtered}\n  />\n</Layout>;',
      true,
    ],
    [
      'multiline unparenthesized return JSX with raw fails',
      'return <Layout\n  className="shell"\n>\n  <ObjectNavigation\n    items={objects}\n  />\n</Layout>;',
      false,
    ],
    [
      'multiline JSX local const slot without parens',
      'const nav = <ObjectNavigation\n  items={filtered}\n/>;\nreturn <Layout>{nav}</Layout>;',
      true,
    ],
    [
      'let conditional slot in if branch',
      'let nav = null;\nif (ready) {\n  nav = <ObjectNavigation items={filtered} />;\n}\nreturn <Layout>{nav}</Layout>;',
      true,
    ],
    [
      'let conditional slot with raw collection fails',
      'let nav = null;\nif (ready) {\n  nav = <ObjectNavigation items={objects} />;\n}\nreturn <Layout>{nav}</Layout>;',
      false,
    ],
    [
      'slot only tested as condition (not rendered) cannot authorize',
      'const nav = <ObjectNavigation items={filtered} />;\nreturn <div>{nav ? "ok" : "no"}</div>;',
      false,
    ],
  ]) {
    for (const wrapperKind of ['arrow', 'function']) {
      const header = wrapperKind === 'arrow' ? 'export const AppShell = () => {' : 'export function AppShell() {';
      const source = `
        ${header}
          const filtered = objects.filter(item => canUseEntityOperation(access, item.entityKey, META_ENTITY_READ));
          ${body}
        }
      `;
      assert.equal(navigationGate([entry(source, '/app/ConditionalShell.tsx')]), expected, `${wrapperKind}: ${label}`);
    }
  }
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

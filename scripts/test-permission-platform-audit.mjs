// Platform regression matrix. Every scenario runs the distributed CLI. A different
// failure, a configuration error or an unbound adapter cannot stand in for proof.
import assert from 'node:assert/strict';
import test from 'node:test';
import { goodFiles, contextSources, view, outer, inner, mixed } from '../skills/make-app-permission/scripts/fixtures/permission-audit-sources.mjs';
import { direct as base, expect, fixture, serviceFile, ui } from './lib/permission-audit-fixture.mjs';

const pageFile = 'features/objects/SchemaObjectPage.jsx';
const routerFile = 'router/AppRouter.jsx';
const change = (text, from, to) => {
  const changed = text.replace(from, to);
  assert.notEqual(text, changed, String(from));
  return changed;
};
const rowsError = 'record_rows_not_cleared_on_read_revoke';
const routeError = 'entity_route_not_gated_by_meta_entity_read';
const navError = 'entity_navigation_not_gated_by_meta_entity_read';
const refreshReview = 'access_reload_requires_review';

function verify(t, expected, {files = ui, service = goodFiles.service, config} = {}) {
  const overrides = { [serviceFile]: service };
  if (config) overrides['config.json'] = JSON.stringify(config);
  const run = fixture(t, overrides, files);
  const result = config ? run('--config', 'config.json') : run();
  expect(result, expected === 'PASS' ? 0 : expected === refreshReview ? 2 : 1);
  if (expected === 'PASS') assert.deepEqual(result.diagnostics, [], result.text);
  else assert.ok(result.diagnostics.includes(expected), result.text);
}

const check = (name, expected, options) => test(name, t => verify(t, expected, options));
check('基础对照', 'PASS');

const init = 'const body = { scope };';
const wire = 'headers, body: JSON.stringify(body)';
for (const [label, payload, options] of [
  ['只传应用范围', init],
  ['直接写入', 'const body={scope,filter:req.body.filter};'],
  ['合并写入', init+' Object.assign(body, {filter:req.body.filter});'],
  ['别名写入', init+' const outgoing=body; outgoing.filter=req.body.filter;'],
  ['请求选项展开', 'const body={scope, filter:req.body.filter}; const payload={body:JSON.stringify(body)};', 'headers, ...payload'],
]) {
  test('IAM-' + label, async t => {
    const service = (payload === init ? base : change(base, init, payload)).replace(wire, options ?? wire);
    // Only this fixed repository fixture runs. Intercept transport before
    // invoking the registered route and independently check its final JSON.
    const mock = change(service, 'return fetch(', 'return capture(').replace('process.env.MAKE_APP_KEY','"Widget"');
    assert.doesNotMatch(mock, /\bfetch\(/);
    const module = await import('data:text/javascript,' + encodeURIComponent('const capture=(_,o)=>JSON.parse(o.body);\n' + mock));
    let handler;
    module.registerPrincipalPermissionRoutes({get(_,fn){ handler = fn; }});
    const filter = {expression:'FROM_REQUEST'};
    const actual = await handler({headers:{},verifiedIdentity:{tenantId:'tenant'},body:{filter}});
    assert.deepEqual(actual, {scope:'make://tenant/meta/app/Widget', ...(payload === init ? {} : {filter})});
    verify(t, payload === init ? 'PASS' : 'untrusted_permission_filter', {service});
  });
}

// Keep independent write checks but remove the baseline route/row evidence.
function withList(names, sources) {
  const files = {...ui, 'features/objects/WorkspaceExtras.jsx': goodFiles.page.replace(/^.*<MasterDataCanvasTable .*$/m,'')};
  delete files[pageFile];
  if (names.includes('App.jsx')) delete files[routerFile];
  names.forEach((name,i) => { files[name] = sources[i]; });
  return {files};
}
const keyed = contextSources.with(3,change(contextSources[3], 'const result=useItems','const query={key:"other"}; const result=useItems'));
const guarded = sources => withList(['App.jsx','auth.tsx','router.tsx','page.tsx','items.ts'], sources);
const route = (i, from, to) => guarded(keyed.with(i, change(keyed[i], from, to)));
check('路由同对象', 'PASS', guarded(keyed));
check('路由改读另一对象', rowsError, route(4, 'loadRows(key,', 'loadRows(query.key,'));
check('路由守卫参数错配', routeError, route(3,'entity={entityKey}', 'entity={other}'));
check('路由仅交换解构顺序', 'PASS', route(1, '{access,schema}', '{schema,access}'));
check('路由仅改参数名', 'PASS', guarded(keyed.map(s => s.replaceAll(/\bentityKey\b/g, 'resourceKey'))));

const component = change(view, 'const access = useAccess();', 'function View({previousRows,entityKey,entity,filter}) { const access = useAccess();')
  .replace(/if \(access && [^;]+;/,'') + '\n}';
const chain = [component, outer, inner];
const list = sources => withList(['view.tsx','records.ts','list.ts'], sources);
const rows = (i, from, to) => list(chain.with(i, change(chain[i], from, to)));
check('同对象共享列表', 'PASS', list(chain));
check('禁用条件改为恒真', rowsError, rows(1,'enabled ? query','true ? query'));
check('清空后拼回旧行', rowsError, rows(0,'rows.map(formatRow)','rows.map(formatRow).concat(previousRows)'));
check('后续属性覆盖行源', rowsError, rows(0,'rows={displayRows}','rows={displayRows} {...{rows:previousRows}}'));
check('记录日志后异对象查询', rowsError, rows(1,'fetchRows(entityKey, page, signal)',"(track(entityKey), fetchRows('other',page,signal))"));
check('共享列表仅改内部字段名', 'PASS', list(chain.map(s => s.replaceAll('scopeKey','scopeId').replaceAll('appliedGeneration','appliedVersion'))));

const menu = jsx => ({files:{...ui,[pageFile]:change(goodFiles.page,'<ObjectNavigation object={object} visible={canViewEntity} />',jsx)}});
check('已过滤菜单', 'PASS', menu(mixed));
check('未过滤菜单', navError, menu(change(mixed, 'entries.map','raw.map')));
check('链接目标被覆盖', navError, menu(change(mixed,'to={row.key}',"to={row.key} {...{to:'/objects/other'}}")));
const frame = `function Frame({records,choices}) {
  return <ObjectNavigation entities={records} menuItems={choices}/>;
}
function AccountPage() {
  const visible = objects.filter(el => canUseEntityOperation(access, el.key, META_ENTITY_READ));
  return <Frame records={visible} choices={objects} />;
}`;
check('转发两个已过滤集合', 'PASS', menu(change(frame,'choices={objects}','choices={visible}')));
check('转发未过滤的实际菜单', navError, menu(frame));

const refreshPage = goodFiles.page.replaceAll('refreshPermissions','refresh') + '\nuseEffect(()=>recordState.refresh(),[entityKey]);';
const alias = page => ({files:{...ui,[pageFile]:page},config:{symbols:{refreshPermissions:'refresh'}}});
check('同名业务刷新', 'PASS', alias(refreshPage));
check('仅改业务方法名', 'PASS', alias(refreshPage.replaceAll('recordState.refresh()', 'recordState.reload()')));
check('真正的权限刷新', refreshReview, alias(change(refreshPage, '()=>recordState.refresh()', '()=>refresh()')));

// Keep the original mixed workspaces as explicit negatives. A guarded child
// or a proven shared list cannot also clear a second component's stale values.
for (const [label, scenario] of [['路由',guarded(keyed)],['列表',list(chain)]]) {
  const extra = change(goodFiles.page, 'rows={tableRows}', 'rows={unproven}');
  check(label+'证据不可借给第二张表',rowsError,{files:{...scenario.files,'features/objects/WorkspaceExtras.jsx':extra}});
}

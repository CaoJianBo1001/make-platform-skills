import assert from 'node:assert/strict';
import test from 'node:test';
import {
  goodFiles,
  view,
  outer,
  inner,
} from '../skills/make-app-permission/scripts/fixtures/permission-audit-sources.mjs';
import { direct as service, expect, fixture, pageFile, serviceFile } from './lib/permission-audit-fixture.mjs';

const newPage = 'apps/ui/src/pages/Panels.tsx';
const caller = 'apps/ui/src/pages/Account.tsx';

const rowsFailure = 'record_rows_not_cleared_on_read_revoke';
const gridFailure = 'entity_navigation_flow_unverified';
const menuFailure = 'entity_navigation_not_gated_by_meta_entity_read';
const inputFailure = 'untrusted_permission_filter';
const scopeReview = 'permission_filter_requires_review';
const timelineReview = 'timeline_access_requires_review';
const ownerReview = 'record_row_owner_requires_review';
const pass = { code: 0, diagnostics: [] };
const fail = (...diagnostics) => ({ code: 1, diagnostics });
const review = (...diagnostics) => ({ code: 2, diagnostics });
const samples = [];
function add(id, content, expected, location) {
  assert.ok(expected, id);
  samples.push({ id, location, files: typeof content === 'string' ? { [newPage]: content } : content, ...expected });
}

const timeline = `import { MobileTimeline as Stream } from '@qfei-design/make-app-mobile/primitives';
export function Events({container,small}) {
 return small ? <Stream items={container.rows.map(x=>({key:x.eventId,title:x.nodeName,result:x.actionResult}))}/>
 : <ActivityTable rows={container.rows} />;
}`;
const card = `export default function Detail({cursor}) {
 const values=useMemo(()=>cursor.rows.map(x=>renderValue(x)),[cursor.rows]);
 return <ReportTable rows={values} virtualSource={cursor.virtualSource}/>;
}`;
const consumer = `import Details from './Panels';
export function NewPage({options}) {
 const current=useSearch(options);
 return <Details cursor={current}/>;
}`;
const table = `export function Read({access,entity,rows}) {
 const read=canUseEntityOperation(access,entity,'data.record.read');
 const shown=read ? rows : [];
 return <ResultTable entityKey={entity} access={access} rows={shown}/>;
}`;
const grid = `import { MobileWorkbenchGrid } from '@qfei-design/make-app-mobile/shell';
import { useNavigate } from 'react-router-dom';
export function Hub({access,links}) {
 const nav=useNavigate();
 const shown=links.filter(link=>canUseEntityOperation(access,link.key,'meta.entity.read'));
 return <MobileWorkbenchGrid items={shown} onSelect={k=>nav('/items/'+k)} />;
}`;
const panelFiles = { [newPage]: card, [caller]: consumer };
const withCaller = source => ({ ...panelFiles, [caller]: source });
const beforeTable = statement => table.replace('return <Result', statement + 'return <Result');
const withState = update => table.replace('const shown=read ? rows : [];', 'const [shown,setShown]=useState(rows); ' + update);
const withBody = body => service.replace('const body = { scope };', body);
const iam = source => ({ [serviceFile]: source });
const staleRows = fail(rowsFailure);
const invalidGrid = fail(gridFailure);
const invalidMenu = fail(menuFailure);
const untrusted = fail(inputFailure);
const checkScope = review(scopeReview);

add('00-clean', {}, pass);
add('01-history', timeline, review(timelineReview));
add('02-two-roots', panelFiles, review(ownerReview));
add(
  '03-with-real-table',
  timeline + '\nexport function Other({stale}) { return <ResultTable rows={stale}/>; }',
  fail(rowsFailure, timelineReview)
);
add('04-known-deny', withCaller(consumer.replace('cursor={current}', 'cursor={stale}')), staleRows);
add('05-wrong-rows', timeline.replace('rows={container.rows}', 'rows={other.rows}'), staleRows);
add('06-dual', { ...panelFiles, 'apps/ui/src/pages/Else.tsx': timeline }, review(timelineReview, ownerReview));
add('07-unused-history',
  timeline.replace('return small ? ', 'const unused = ').replace(' : <ActivityTable', ';return <ActivityTable'),
  staleRows);
for (const [id, binding] of [
  ['08-parent-also-named', '{default as Results}'],
  ['09-parent-also-default', 'Results'],
]) {
  const more = `import ${binding} from './Panels'; export function More({stale}) {return <Results cursor={stale}/>;}`;
  add(id, { ...panelFiles, 'apps/ui/src/pages/More.tsx': more }, staleRows, /More\.tsx:\d+/);
}
for (const [id, mapping] of [
  ['10-projected-other', '(x,i)=>archive[i]'],
  ['11-projected-other-real', 'x=>archive.find(old=>old.id===x.id)'],
]) {
  add(id, { ...panelFiles, [newPage]: card.replace('x=>renderValue(x)', mapping) }, staleRows);
}
add('12-grid', grid, pass);
add('13-grid-plain', grid.replace('items={shown}', 'items={links}'), invalidGrid);
const pendingMenu = grid.replace('return <Mobile', 'const menu=<Mobile');
const afterRender = statement => pendingMenu.replace(' />;', ` />;${statement} return menu;`);
add('14-grid-post-alias', afterRender('const finalItems=shown; finalItems.push(links[0]);'), invalidGrid);
add('15-grid-modify-key', afterRender('shown[0].key=links[0].key;'), invalidGrid);
add('16-grid-rename-key', grid.replace('return <Mobile', 'shown[0].key=links[0].key;return <Mobile'), invalidGrid);
add('17-grid-late-mutate', afterRender('shown.push(links[0]);'), invalidGrid);
add('18-grid-source-key', grid.replace('return <Mobile', 'links[1].key=links[0].key;return <Mobile'), invalidGrid);
add('19-grid-routes', grid.replace("'/items/'+k", "'/items/'+other"), invalidGrid);

add('20-rows', table, pass);
add('21-rows-assign', beforeTable('shown.push(...rows);'), staleRows);
add('22-rows-repopulate', beforeTable('const visible=shown;visible.push(...rows);'), staleRows);
add(
  '23-inline-present',
  table.replace('return <Result', 'const view=<Result').replace('/>;', '/>;shown.push(...rows);return view;'),
  staleRows
);
add('24-record-state', withState('if(!read) setShown([]);'), staleRows);
add('25-denied-change', beforeTable('access=active;'), staleRows);
add(
  '26-unbound-history-shadow',
  timeline.replace('export function Events({container,small})', 'export function Events({container,small,Stream})'),
  staleRows
);
add('27-scope-replace', beforeTable('entity=other;'), staleRows);
add(
  '28-dead-history-alias',
  timeline.replace('return small ?', 'const preview = () =>').replace(' : <ActivityTable', ';return <ActivityTable'),
  staleRows
);
add(
  '29-rename-field',
  {
    [newPage]: card.replaceAll('cursor', 'feed').replaceAll('values', 'output'),
    [caller]: consumer.replace('cursor', 'feed'),
  },
  review(ownerReview)
);
add('30-lit-mutable', withState('if(!read) setShown([]); else setShown(rows);'), staleRows);
add('31-wrong-disable', table.replace('rows={shown}', 'rows={shown} onDataLoad={loadAll}'), staleRows);
add(
  '32-empty-menu',
  grid.replace("links.filter(link=>canUseEntityOperation(access,link.key,'meta.entity.read'))", 'links'),
  invalidGrid
);
add(
  '33-multi-table',
  table
    .replace('return <Result', 'return <><LostTable rows={rows}/><Result')
    .replace('rows={shown}/>;', 'rows={shown}/></>;'),
  staleRows
);
add('34-shared-bad-rows', withCaller(consumer.replace(
  'const current=useSearch(options);', 'const current=useMemo(()=>({rows:stale}),[]);'
)), staleRows);

const demo =
  view
    .replace(
      'const access = useAccess();',
      'function View({previousRows,entityKey,entity,filter}){const access=useAccess();'
    )
    .replace(/if \(access && [^;]+;/, '') + '\n}';
const hookFiles = source => ({
  [pageFile]: goodFiles.page.replace(/^.*<MasterDataCanvasTable .*$/m, ''),
  'apps/ui/src/view.tsx': source,
  'apps/ui/src/records.ts': outer,
  'apps/ui/src/list.ts': inner,
});
for (const [name, to, expected] of [
  ['35-hook-control', 'rows.map(formatRow)', pass],
  ['36-hook-other', 'rows.map((value,i)=>previousRows[i])', staleRows],
  ['37-hook-stale', 'rows.map(value=>previousRows.find(it=>it.id===value.id))', staleRows],
  ['38-hook-changed', 'rows.map(value=>({...value,hidden:previousRows[0].hidden}))', staleRows],
  ['39-hook-append', 'rows.map(formatRow).concat(previousRows)', staleRows],
  ['40-hook-remap', 'rows.map(entry=>({id:entry.id}))', pass],
]) {
  add(name, hookFiles(demo.replace('rows.map(formatRow)', to)), expected);
}
for (const [id, body, expected] of [
  ['41-scope-control', 'const body={scope};', pass],
  ['42-scope-body', 'const body={scope:req.body.scope};', untrusted],
  ['43-scope-transform', 'const body={scope:buildScope(req)};', checkScope],
  ['44-scope-rename', 'const input=req; const body={scope:input.body.scope};', untrusted],
  ['45-scope-destructure', 'const {scope:requested}=req.body; const body={scope:requested};', untrusted],
  ['46-scope-ambiguous', 'const body={scope:otherScope};', checkScope],
  ['47-filter-body', 'const body={scope,filter:req.body.filter};', untrusted],
  ['48-filter-rename', 'const input=req;const body={scope,filter:input.body.filter};', untrusted],
  ['49-scope-conditional', 'const requested=req.body.scope;const body={scope:requested||scope};', untrusted],
  ['50-scope-match', 'const body={scope};const payload=body;payload.scope=req.body.scope;', untrusted],
]) {
  add(id, iam(withBody(body)), expected);
}
// Two unrelated authority inputs. Neither the spelling nor position proves currency.
for (const [id, body, expected] of [
  ['51-meta-regular', 'canUseEntityOperation(access,el.key,"meta.entity.read")', invalidMenu],
  ['52-meta-other', 'canUseEntityOperation(access,el.key,"data.record.read")', invalidMenu],
  ['53-meta-alias', 'canUseEntityOperation(oldAccess,el.key,"meta.entity.read")', invalidMenu],
])
  add(
    id,
    `export function Browse({access,oldAccess,nodes}){const selected=nodes.filter(el=>${body});return <ObjectNavigation items={selected}/>;}`,
    expected
  );
const ordinary = `export function Browse({access,nodes}){const selected=nodes.filter(el=>canUseEntityOperation(access,el.key,"meta.entity.read"));return <ObjectNavigation items={selected}/>;}`;
add(
  '54-meta-raw-append',
  ordinary.replace('return <', 'const values=selected;values.push(nodes[0]);return <'),
  invalidMenu
);
add('55-meta-registered', ordinary.replace('return <', 'selected.push(nodes[0]);return <'), invalidMenu);
add(
  '56-meta-statement',
  ordinary.replace('return <', 'const view=<').replace('/>;}', '/>;selected.push(nodes[0]);return view;}'),
  invalidMenu
);

assert.deepEqual(
  samples.map(({ id }) => Number(id.slice(0, 2))),
  Array.from({ length: 57 }, (_, i) => i)
);
const independent = samples.length;
add('single permission input', ordinary, pass);
add('renamed inputs', ordinary.replaceAll('access', 'rights').replaceAll('nodes', 'targets'), pass);
add(
  'second authority, reordered inputs',
  ordinary.replace('{access,nodes}', '{other,nodes,access}'),
  invalidMenu
);
add(
  're-export with another invalid caller',
  {
    ...panelFiles,
    'apps/ui/src/pages/index.ts': "export {default as Results} from './Panels';",
    'apps/ui/src/pages/More.tsx':
      "import {Results} from './index'; export function More({stale}) {return <Results cursor={stale}/>;}",
  },
  staleRows, /More\.tsx:\d+/
);
add(
  'second alias mutates shared entry',
  grid.replace('return <Mobile', 'const a=shown; const row=a[0]; row.key=links[0].key; return <Mobile'),
  invalidGrid
);
add(
  'mutable upstream hook projection',
  { [newPage]: card.replace('return <Report', 'values.push(stale); return <Report'), [caller]: consumer },
  staleRows
);
add(
  'post-render record alias',
  table
    .replace('return <Result', 'const a=shown;const b=a;const v=<Result')
    .replace('/>;', '/>;b.push(...rows);return v;'),
  staleRows
);

add('valid named default caller', withCaller(consumer.replace('import Details', 'import { default as Details }')), review(ownerReview));
add(
  'valid re-export and directory index',
  {
    [newPage]: card,
    'apps/ui/src/shared/index.ts': "export {default as Entry} from '../pages/Panels';",
    [caller]: consumer.replace("Details from './Panels'", "{ Entry as Details } from '../shared'"),
  },
  review(ownerReview)
);
add(
  'dead returned callback is not the timeline',
  timeline.replace('return small ?', 'return () => small ?'),
  staleRows
);
const slot = timeline.replace('return small ?', 'const slot=<> {small ?');
add('stable projected template', slot.replace('/>;\n}', '/>}</>;return <section>{slot}</section>;\n}'), review(timelineReview));
add('unused projected template', slot.replace('/>;\n}', '/>}</>;return null;\n}'), staleRows);
add('changing upstream holder', withCaller(consumer.replace('return <Details', 'current.rows=prior;return <Details')), staleRows);

for (const [id, body, result, requestName] of [
  ['trusted scope alias', 'const alias=scope;const body={scope:alias};', pass],
  ['missing outbound scope', 'const body={other:scope};', checkScope],
  ['destructured filter', 'const input=req; const {filter:f}=input.body;const body={scope,filter:f};', untrusted],
  ['nested scope alias', 'const r=req;const input=r;const x=input["body"];const body={scope:x.scope};', untrusted],
  ['literal scope from another application', 'const body={scope:"make://wrong/meta/app/Other"};', checkScope],
  ['renamed verified identity input', 'const body={scope};', pass, 'requestContext'],
  ['misleading local scope', 'const body={scope:override};', checkScope],
]) {
  const source = withBody(body);
  add(id, iam(requestName ? source.replaceAll('req', requestName) : source), result);
}

add('a read-only alias does not change the rendered input', beforeTable('const alias=shown; void alias.length;'), pass);
add(
  'destructured menu entry mutation after JSX',
  grid
    .replace('return <Mobile', 'const element=<Mobile')
    .replace(' />;', ' />;const [first]=shown;first.key=links[0].key;return element;'),
  invalidGrid
);
add(
  'bound grid source alias before filtering',
  grid
    .replace('const shown=', 'const src=links;const shown=')
    .replace('return <Mobile', 'src[1].key=links[0].key;return <Mobile'),
  invalidGrid
);
add(
  'ambiguous arrow menu',
  ordinary.replace('function Browse({access,nodes})', 'const Browse=({access,nodes,other})=>'),
  invalidMenu
);
add('ambiguous grid', grid.replace('access,links', 'links,access,other'), invalidGrid);
for (const [id, from, to, expected] of [
  ['app input cannot supply the configured key', 'process.env.MAKE_APP_KEY', 'req.body.appKey', untrusted],
  ['identity field overwritten by input', 'const tenantId', 'req.verifiedIdentity=req.body;const tenantId', untrusted],
  ['no body sent to IAM', ', body: JSON.stringify(body)', '', checkScope],
]) {
  add(id, iam(service.replace(from, to)), expected);
}
add('named auth input sent through a function parameter',
  iam(withBody('const body={scope:req.body.scope};').replaceAll('req', 'ctx')), untrusted);
add('invisible timeline branch', timeline.replace('return small ?', 'return false ?'), staleRows);

for (const [id, from, to] of [
  ['late hook entity switch', 'return <RecordTable', 'entityKey=other; return <RecordTable'],
  ['mismatched hook principal', 'permits(entityKey,"meta.entity.read")', 'canUseEntityOperation(other,entityKey,"meta.entity.read")'],
  ['callback closing over an old result', 'const displayRows', 'const formatRow = row => previousRows[0];const displayRows'],
  ['row mutated after memo', 'return <RecordTable', 'const ref=displayRows;ref.push(...previousRows);return <RecordTable'],
  ['partial external field projection', 'rows.map(formatRow)', 'rows.map(row=>({...row,status:cache[row.id]}))'],
]) {
  add(id, hookFiles(demo.replace(from, to)), staleRows);
}

// Replay the older identity fixture separately. A raw request header has
// no evidence of gateway verification. The trusted control is case 00.
add('forwarding raw tenant header', iam(goodFiles.service
  .replace(', verifiedIdentity: req.verifiedIdentity', '')
  .replace('context.verifiedIdentity.tenantId', "context.headers['x-tenant-id']")), untrusted);
add('browser identity forwarded under a trusted label',
  iam(goodFiles.service.replace('verifiedIdentity: req.verifiedIdentity', 'verifiedIdentity: req.body')), untrusted);
add('alias of identity rewritten from form data',
  iam(service.replace('const tenantId', 'const ref=req.verifiedIdentity;ref.tenantId=req.body.id;const tenantId')), untrusted);
add('loader reads another store', { [pageFile]: goodFiles.page.replace('recordState.loadPage', 'otherState.loadPage') }, staleRows);
add('renamed store with same loading gate', { [pageFile]: goodFiles.page.replaceAll('recordState', 'recordsSource') }, pass);
add('disconnected raw input through destructuring', iam(withBody('const {scope:other}=req.body;const body={scope};')), pass);
add(
  'shadowed metadata constant',
  ordinary
    .replace('const selected', 'const META_ENTITY_READ="data.record.read";const selected')
    .replace('el.key,"meta.entity.read"', 'el.key,META_ENTITY_READ'),
  invalidMenu
);
add(
  'same name local UI callback',
  table.replace('const read=', 'const canUseEntityOperation=()=>true;const read='),
  fail('permission_helper_unconditional_allow', rowsFailure)
);

for (const sample of samples) {
  test(sample.id, t => {
    const run = fixture(t, sample.files);
    for (const flags of [[], ['--strict-warnings']]) {
      const result = run(...flags);
      expect(result, sample.code);
      const note = [sample.id, ...flags, result.text].join(' ');
      assert.deepEqual(result.diagnostics.sort(), [...sample.diagnostics].sort(), note);
      if (sample.location) assert.match(result.text, sample.location, note);
    }
  });
}

test('inspect final JSON of the synthetic IAM examples without network access', async () => {
  for (const { id, files: overrides, code } of samples.slice(0, independent)) {
    if (!overrides[serviceFile] || code === 2) continue;
    const source = overrides[serviceFile].replace('process.env.MAKE_APP_KEY', '"Unit"');
    const mock = 'const fetch = (_, options) => JSON.parse(options.body);\n';
    const app = await import('data:text/javascript,' + encodeURIComponent(mock + source));
    let handler;
    app.registerPrincipalPermissionRoutes({
      get: (_, fn) => {
        handler = fn;
      },
    });
    const body = { scope: 'sample-input', filter: { expression: 'sample' } };
    const payload = await handler({ body, verifiedIdentity: { tenantId: 'Example' }, headers: {} });
    if (code === 0) assert.deepEqual(payload, { scope: 'make://Example/meta/app/Unit' }, id);
    else if (id.includes('filter')) assert.deepEqual(payload.filter, body.filter, id);
    else assert.equal(payload.scope, body.scope, id);
  }
});

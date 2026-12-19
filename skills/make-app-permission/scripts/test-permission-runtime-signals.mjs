import { page, view, outer, inner, contextSources } from './fixtures/permission-audit-sources.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runtimeSignals, accessReloadRisks } from './permission-runtime-signals.mjs';

const provider = `
export const useAccess = () => useContext(AccessContext);
export const trim = (schema, access) => ({ ...schema, entities: schema.entities.filter(entity => canUseEntityOperation(access, entity.key, "meta.entity.read")) });
function PermissionProvider() {
 const [generation, setGeneration] = useState(0);
 const key = scope + generation;
 useEffect(() => {
  loadPermission().then(async raw => {
   const access = normalizeAccess(raw);
   const schema = await getSchema({refresh:true});
   setState({key,value:{access,schema:trim(schema,access),generation}});
  });
 }, [key]);
 const value = state.key === key && state.value ? {...state.value,refresh:()=>setGeneration(n=>n+1)} : null;
 if (!value) return <Spin />;
 return <AccessContext.Provider value={value}><div key={key}>{children}</div></AccessContext.Provider>;
}`;
const hook = `export const useRecords = (entityKey, filter, enabled = true) => {
 const [state,setState] = useState({rows:[]});
 useEffect(() => { if (!enabled) {setState({rows:[],total:0});return;} loadRows(); return () => controller.abort(); }, [enabled]);
 const current = enabled && state.entityKey === entityKey;
 return {rows: current ? state.rows : []};
};`;
const nav = `const access = useAccess();
const navigation = access ? entries.filter(item => access.schema.entities.some(entity => entity.key === item.entityKey)) : entries;
return <Menu>{navigation.map(item => <Menu.Item key={item.entityKey} />)}</Menu>;`;
const all = [provider, page, hook, nav];
test('refresh capability does not prove that route changes reuse access', () => {
  for (const dep of ['pathname', 'location.pathname', 'activeMenu', 'entityKey', 'route.params.id']) {
    const source = provider.replace('[key]', '[key, ' + dep + ']');
    assert.equal(runtimeSignals([source]).refresh, true);
    assert.ok(accessReloadRisks(source).length, dep);
  }
  for (const source of [
    'useEffect(refreshPermissions, [pathname])',
    'React.useLayoutEffect(() => api.fetchMakeSchema(), [activeEntityKey])',
    'useEffect(() => { refreshPermissions(); refreshSchema(); }, [selectedMenuKey])',
  ]) assert.ok(accessReloadRisks(source).length, source);
  for (const safe of [provider, provider.replace('[key]', '[show, key, callbacks.clear]'),
    'const debug = "<SchemaProvider key={pathname} />"', 'useEffect(() => loadRecords(), [entityKey])',
    'useEffect(() => loadRecordWritePermissions(), [entityKey])',
    'useEffect(refreshPermissions, [identity])',
    'useEffect(() => { refreshPermissions(); refreshSchema(); }, [identity])']) {
    assert.deepEqual(accessReloadRisks(safe), []);
  }
});
test('generation context, schema navigation and query hook accept arbitrary identifiers', () => {
 assert.deepEqual(runtimeSignals(all), {refresh:true, route:true, navigation:true, rows:true});
 assert.deepEqual(runtimeSignals(all.map(s=>s.replaceAll('readable','allowed').replaceAll('useRecords','useInvoices').replaceAll('generation','revision').replaceAll('setGeneration','setRevision'))), runtimeSignals(all));
});
for (const dependencies of ['[key, show, clear]', '[show, key, clear]', '[show, clear, key]', '[\n show, key, clear,\n]', '[show, key, callbacks.clear]']) {
 test(`refresh effect accepts its generation key among dependencies: ${dependencies}`, () => {
  assert.deepEqual(runtimeSignals([provider.replace('[key]', dependencies), page, hook, nav]), runtimeSignals(all));
 });
}
for (const dependencies of ['[]', '[show, clear]', '[keyExtra, show]', '["key", show]', '[state.key, show]', '[ready && key]']) {
 test(`refresh effect requires an exact generation dependency: ${dependencies}`, () => {
  assert.equal(runtimeSignals([provider.replace('[key]', dependencies)]).refresh, false);
 });
}
test('another effect with the key cannot lend its dependency to the refresh effect', () => {
 const input = provider.replace('[key]', '[show, clear]').replace('const value =', 'useEffect(() => { show(); }, [key]); const value =');
 assert.equal(runtimeSignals([input]).refresh, false);
});
test('additional dependencies do not excuse stale state or a missing Schema refresh', () => {
 for (const [before,after] of [['await getSchema({refresh:true})','cachedSchema'], ['state.key === key && state.value','state.value']]) {
  assert.equal(runtimeSignals([provider.replace('[key]', '[show, key, clear]').replace(before,after)]).refresh, false);
 }
});
for (const [name,index,before,after,key] of [
 ['no schema reload',0,'await getSchema({refresh:true})','cachedSchema','refresh'],
 ['stale context published',0,'state.key === key && state.value','state.value','refresh'],
 ['refresh without generation',0,'setGeneration(n=>n+1)','reloadRecords()','refresh'],
 ['unfiltered schema',0,'schema.entities.filter(entity => canUseEntityOperation(access, entity.key, "meta.entity.read"))','schema.entities','navigation'],
 ['unfiltered menu',3,'navigation.map','entries.map','navigation'],
 ['context trim must authorize the actual Schema item',0,'access, entity.key','access, other.key','navigation'],
 ['trim cannot reattach unchecked entities',0,'read")) });','read")).concat(raw) });','navigation'],
 ['filter predicate must compare the current item',3,'=== item.entityKey','=== other.entityKey','navigation'],
 ['an unfiltered suffix cannot be used for navigation',3,') : entries;',').concat(raw) : entries;','navigation'],
 ['a different menu target cannot replace the verified item',3,'key={item.entityKey}','key={other.entityKey}','navigation'],
 ['a menu target cannot be overwritten by spread',3,'key={item.entityKey}','key={item.entityKey} {...props}','navigation'],
 ['unrelated context',3,'useAccess()','useOtherContext()','navigation'],
 ['missing route permission',1,',"meta.entity.read"',',"data.record.read"','route'],
 ['guard unrelated to read',1,'!readable','!otherFlag','route'],
 ['query always enabled',1,'Boolean(entity) && readable','true','rows'],
 ['direct query must use the subject of the read gate',1,'useRecords(entityKey','useRecords(other','rows'],
 ['old rows retained',2,'rows: current ? state.rows : []','rows: state.rows','rows'],
 ['state not cleared',2,'setState({rows:[],total:0})','setLoading(false)','rows'],
 ['hook not used',1,'useRecords(entityKey','useOtherRecords(entityKey','rows'],
 ['unrelated row source',1,'rows={displayRows}','rows={cachedRows}','rows'],
]) test(name, () => {
 const input = [...all]; input[index] = input[index].replace(before,after);
 assert.notEqual(input[index],all[index]); assert.equal(runtimeSignals(input)[key],false);
});
test('commented signals never count',()=>assert.deepEqual(runtimeSignals(all.map(s=>`/*${s}*/`)),{refresh:false,route:false,navigation:false,rows:false}));

for (const [name,index,before,after,key] of [
 ['either permission is insufficient',1,'&& permits(entityKey,"meta.entity.read")','|| permits(entityKey,"meta.entity.read")','route'],
 ['either permission cannot enable rows',1,'&& permits(entityKey,"meta.entity.read")','|| permits(entityKey,"meta.entity.read")','rows'],
 ['permission wrapper cannot always allow',1,'=> canUseEntityOperation(access, entity, operation)','=> true || canUseEntityOperation(access, entity, operation)','route'],
 ['navigation predicate cannot always allow',0,'canUseEntityOperation(access, entity.key, "meta.entity.read"))','(canUseEntityOperation(access, entity.key, "meta.entity.read") || true))','navigation'],
 ['navigation predicate cannot invert permission',0,'=> canUseEntityOperation(access, entity.key','=> !canUseEntityOperation(access, entity.key','navigation'],
 ['query cannot use OR true',1,'Boolean(entity) && readable','true || readable','rows'],
 ['query cannot use nested fallback',1,'Boolean(entity) && readable','Boolean(entity) && (readable || cached)','rows'],
 ['query cannot invert permission',1,'Boolean(entity) && readable','!readable','rows'],
 ['query cannot use optional permission',1,'Boolean(entity) && readable','readable ? true : cached','rows'],
 ['permission as another argument is insufficient',1,'filter, Boolean(entity) && readable','readable, true','rows'],
 ['denial cannot depend on extra false guard',1,'(!readable || !entity)','(!readable && false)','route'],
 ['row return cannot use OR fallback',2,'enabled && state.entityKey === entityKey','enabled || state.entityKey === entityKey','rows'],
 ['consumer cannot bypass filtered schema',3,'entity.key === item.entityKey)','entity.key === item.entityKey) || true','navigation'],
]) test(name, () => {
 const input = [...all]; input[index] = input[index].replace(before,after);
 assert.notEqual(input[index],all[index]); assert.equal(runtimeSignals(input)[key],false);
});
test('conjunctions, redundant parentheses and guarded alternatives remain valid', () => {
 const input = [...all];
 input[1] = page.replace('Boolean(entity) && readable','((readable && ready) || (readable && cached))');
 assert.equal(runtimeSignals(input).rows,true);
});

test('跨模块滚动列表只有在页面、委托和清理三个环节都绑定时才有撤权证据', () => {
 const files = ['view.tsx','records.ts','list.ts'].map(file => '/ui/' + file);
 const check = (...sources) => runtimeSignals(sources, files).rows;
 assert.equal(check(view, outer, inner), true);
 const nullable = "import { useAccess } from './access';\n" + view.replace('=> canUseEntityOperation', '=> !access || canUseEntityOperation');
 const root = `import { PermissionProvider } from './access';
   const App = () => (<Auth><PermissionProvider><RouterProvider router={router}/></PermissionProvider></Auth>);
   export default App;`;
 const shared = provider.replace('function PermissionProvider', 'export function PermissionProvider');
 const linked = [nullable,outer,inner,shared,root,"import { useAccess } from './access';\n" + nav];
 const inspect = inputs => runtimeSignals(inputs, [...files,'/ui/access.tsx','/ui/App.tsx','/ui/shell.tsx']);
 assert.equal(inspect(linked).rows, true);
 assert.equal(inspect(linked).navigation, true);
 const named = root.replace('const App = () => (','export function App() {return (').replace('export default App;', '}');
 assert.equal(inspect(linked.with(4,named)).rows, true);
 assert.equal(inspect(linked.with(4,named.replace('return (','const sample = ('))).rows, false);
 assert.equal(inspect(linked.with(4,root.replace('<Auth>', '<Auth><RouterProvider router={other}/>'))).navigation, false);
 for (const [i,before,after,key] of [
   [0,'./access','./other','rows'], [4,'./access','./other','rows'],
   [4,'<PermissionProvider>','<Other>','rows'],[4,'export default App','export default Other','rows'],
   [4,'<RouterProvider','</PermissionProvider><RouterProvider','rows'],
   [5,'./access','./other','navigation'],[4,'<PermissionProvider>','<Other>','navigation'],
 ]) {
   const changed = [...linked];
   changed[i] = changed[i].replace(before,after);
   assert.equal(inspect(changed)[key],false,before);
 }
 for (const [index,before,after] of [
  [0,"'./records'","'./other'"],[0,'&& readable','|| readable'],[0,'rows={displayRows}','rows={unfiltered}'],
  [0,'[rows]','[]'],[0,'rows.map(formatRow)','rows.map(formatRow) || cached'],
  [0,'rows={displayRows}','rows={displayRows} rows={old}'],
  [0,'rows={displayRows}','rows={displayRows} data={old}'],
  [0,'return <RecordTable','displayRows.push(old);return <RecordTable'],
  [0,'return <RecordTable','rows.unshift(old);return <RecordTable'],
  [0,'return <RecordTable rows={displayRows} />;', 'const unused = <RecordTable rows={displayRows}/>; return <List items={old}/>;'],
  [0,'rows={displayRows}', 'rows={displayRows} rows="cached"'],
  [0,'rows.map(formatRow)', 'rows.map(formatRow).concat(cache)'],
  [0,'rows.map(formatRow)', 'rows.map(formatRow) ?? old'],
  [0,'rows,loading','rows:other,loading'],
  [1,'=> fetchRows(entityKey, page, signal)', "=> { const pending=fetchRows('other',page,signal); return fetchRows(entityKey,page,signal); }"],
  [1,'(page, signal) =>','(entityKey, signal) =>'],
  [1,'entityKey, page, signal','entityKey, page, unrelated'],
  [2,'scopeKey: scope','scopeKey: wrong'],[2,'appliedGeneration: ++generation.current','appliedGeneration: 1'],
  [2,'state.appliedGeneration','state.other'],[2,'scopeKey: scope','other: scope'],
  [0,'permits(entityKey, "data.record.read")','permits(other, "data.record.read")'],
  [0,'permits(entityKey,"meta.entity.read")','permits(other,"meta.entity.read")'],
  [0,'canUseEntityOperation(access, entity, operation)','canUseEntityOperation(access, other, operation)'],
  [0,'useRecords(entityKey,','useRecords(other,'],[0,'&& readable','&& readable || true'],
  [1,'const query =','const other ='],[1,'fetchRows(entityKey','fetchRows(other'],
  [1,'return useList','if (open) return unfiltered; return useList'],
  [2,'return {rows:', 'if (open) return snapshot; return {rows:'],
  [2,'task.abort();','if(keep)task.abort();'],[2,'store(next);','store(next);store(stale);'],
  [1,"'./list'","'./other'"],[1,'enabled ? query','true ? query'],[1,'query : null','query : query'],
  [1,'return useList','return unsafe(); useList'],[2,'store(undefined)','setError(undefined)'],
  [2,'if (!read)','if (!another)'],[2,'task.abort();','other.abort();'],[2,'task.signal.aborted','false'],
  [2,'[read, key]','[key]'],[2,'[scope, ready]','[scope]'],[2,'release(active.current);',''],
  [2,'value?.controller.abort();',''],[2,'value?.state.virtualSource?.dispose();',''],
  [2,'read && snapshot','true && snapshot'],[2,'snapshot?.scopeKey === scope &&',''],
  [2,'snapshot.appliedGeneration === active.current?.state.appliedGeneration &&',''],
  [2,'current?.result','snapshot?.result'],[2,'current?.virtualSource','snapshot?.virtualSource'],
  [2,'?? []','?? oldRows'],[2,'return {rows:','return {rows: stale}; return {rows:'],
 ]) {
  const variants = [view,outer,inner];
  assert.ok(variants[index].includes(before), before);
  variants[index] = variants[index].replace(before,after);
  assert.equal(check(...variants),false,before);
 }
});


const contextFiles = ['root','auth','router','page','items'].map(name => '/ui/' + name + '.tsx');
test('路由实际挂载守卫的子树，读取被撤销时卸载并中止列表。身份恢复先失效再发布', () => {
 const check = sources => runtimeSignals(sources, contextFiles);
 assert.deepEqual(check(contextSources),{route:true,rows:true,refresh:true,navigation:false});
 assert.ok(check(contextSources.map(s=>s.replace('objects/:','catalog/:').replaceAll('entityKey','itemId')
   .replace('{ entity, children }','{children, entity}').replace('{access,schema}','{schema, access}'))).rows);
 for (const [index, from, to, key] of [
  [2,'objects/:entityKey','records/:other','route'],
  [1,'{access,schema}', '{other: access, schema}', 'route'],
  [3,'rows={result.rows}','rows={result.rows} {...overrides}', 'rows'],
  [3,'return <DataTable','const unused = <DataTable rows={result.rows}/>; return <DataTable rows={old} other', 'rows'],
  [3,'const result=useItems(entityKey,query);','const result=useItems(entityKey,query).concat(old);','rows'],
  [3,'const result=useItems(entityKey,query);','const useItems=() => stale; const result=useItems(entityKey,query);','rows'],
  [3,'const result=useItems(entityKey,query);','const result=useItems(entityKey,query);const extra=useItems(other,query);','rows'],
  [4,'loadRows(key,','loadRows(key || other,','rows'],
  [0,'./auth','./other','refresh'],[0,'./router','./other','route'],[1,'setState(undefined);advance','advance','refresh'],
  [0,'return <PermissionProvider>', 'const unused = <PermissionProvider>', 'route'],
  [1,'setState({schema,access})','setState({schema,access,...raw})','refresh'],
  [1,'if (!state)','if (debug) return children; if (!state)','refresh'],
  [1,'if (!state)','useEffect(() => {setState(old);}, []); if (!state)','refresh'],
  [1,'if (!stop.signal.aborted)', 'if (!stop.signal.aborted || override)', 'refresh'],
  [2,'const routes=', 'const ignored=', 'route'],[2,'createBrowserRouter','makeOtherRoutes','route'],
  [2,'[{path:',"[{path:'objects/:entityKey',element:<Other/>},{path:",'route'],
  [2,'<Workspace/>','<Workspace/>,...raw','route'],
  [3,'return <DataTable','if(raw) return <DataTable rows={raw}/>;return <DataTable','rows'],
  [4,'return value;', 'if(raw) return old; return value;', 'rows'],
  [4,'rows:w.data', 'rows:w.data,...old', 'rows'],
  [4,'update({rows:w.data});', 'update({rows:w.data});update({rows:old});','rows'],
  [4,"key,'GET'", "key,'POST'", 'rows'],
  [1,'[version]', '[]','refresh'],[1,'stop.abort()', 'other.abort()','refresh'],
  [1,'!stop.signal.aborted','true','refresh'],[1,'/schema','/other','refresh'],
  [1,"'GET',undefined,stop.signal","'GET',undefined,other.signal",'refresh'],
  [1,'!isPrincipalPermissionResultValid(wire)','false','refresh'],
  [1,'setState({schema,access})','setState({schema:cached,access})','refresh'],
  [1,'if (!state)','if (false)','refresh'],
  [1,'meta.entity.read','data.record.read','route'],[1,'access,entity,','access,wrong,','route'],
  [1,'x.key === entity','x.key === other','route'],[1,'|| !canUse','&& !canUse','route'],
  [1,'return <Forbidden/>','return children','route'],[2,'./page','./unused','route'],
  [2,'<Workspace/>','<Other/>','route'],[3,'./auth','./other','route'],
  [3,'entity={entityKey}','entity={other}','route'],[3,'entityKey={entityKey}','entityKey={other}','route'],
  [3,'return <Authorize','if(open)return <Content/>; return <Authorize','route'],
  [1,'data.record.read','meta.entity.read','rows'],[3,'./items','./other','rows'],
  [3,'useItems(entityKey','useItems(other','rows'],[3,'rows={result.rows}','rows={old.rows}','rows'],
  [4,'controller.abort()','other.abort()','rows'],[4,'!controller.signal.aborted','true','rows'],
  [4,'undefined,controller.signal','undefined,undefined','rows'],[4,'[key,query]','[query]','rows'],
 ]) {
   const inputs = [...contextSources];
   assert.ok(inputs[index].includes(from),from);
   inputs[index] = inputs[index].replace(from,to);
   const signals = check(inputs);
   assert.equal(signals[key], false, from);
   if (key === 'route') assert.equal(signals.rows, false, from);
 }
});


test('普通业务刷新误调访问恢复要复核。保留拒绝恢复和普通列表刷新', () => {
 const records = 'const handleRefreshRecords = useCallback(async () => { await refreshPermissions(async () => await refreshSchema()); }, []);';
 const data = 'const app = useAccess();const read = canUseEntityOperation(app.access, key, "data.record.read");';
 for (const source of [records,
   data + '<Button onClick={app?.refresh ?? refresh}>刷新</Button>',
   data + '<button aria-label="刷新" onClick={app.refreshPermissions}><Icon/></button>']) {
   assert.ok(accessReloadRisks(source).some(risk => risk.includes('business refresh')),source);
 }
 for (const source of [
   records.replace('handleRefreshRecords','recoverAfterDenial'),
   records.replace('refreshPermissions','reloadRows').replace('refreshSchema','loadPage'),
   data + '<Button onClick={app?.refresh}>刷新权限</Button>',
   data + '<Button onClick={list.refresh}>刷新</Button>',
   data + '<Button onClick={app?.refresh}>重新检查</Button>',
   'const sample = "<button onClick={app.refresh}>刷新</button>";',
 ]) assert.deepEqual(accessReloadRisks(source), []);
});

test('刷新别名按调用接收者区分，身份来源和无法归属的方法仍须复核', () => {
 const list = 'const state=useList(key,api,{enabled:allowed}); const data=state.items; <Grid rows={data} onDataLoad={state.loadPage}/>;';
 const effect = 'useEffect(()=>state.refresh(),[entityKey])';
 assert.deepEqual(accessReloadRisks(list+effect, 'refresh'), []);
 for (const source of [
  effect, list+effect.replace('state.refresh','session.refresh'),
  list+effect.replace('state.refresh','refresh'), list+effect.replace('state.refresh','state.refreshPermissions'),
  list.replace('useList','usePermissions')+effect, list+'const permissions=state.access;'+effect,
  list+'function Other(state){'+effect+'}',
  'function One(){'+list+'}function Other(){'+effect+'}',
  list+'function Other(){const state=access;'+effect+'}',
 ]) assert.ok(accessReloadRisks(source,'refresh').length,source);
});

test('路由或列表 Hook 的撤权证据只能覆盖对应的渲染位置',()=>{
  const stale='function Other(){return <DataTable rows={stale}/>;}';
  for(const [sources, files, index] of [
    [contextSources,contextFiles,3],[[view,outer,inner],['/ui/view.tsx','/ui/records.ts','/ui/list.ts'],0],
    [all,[],1],
  ]){
    assert.equal(runtimeSignals(sources,files).rows,true);
    assert.equal(runtimeSignals([...sources,stale],files.length ? [...files,'/ui/b.jsx'] : []).rows,false);
    assert.equal(runtimeSignals(sources.with(index,sources[index]+'\n'+stale),files).rows,false);
  }
});

test('列表及受保护子组件不能向另一对象的表格借出读权',()=>{
  for (const [sources,files,index,rows] of [
    [contextSources,contextFiles,3,'rows={result.rows}'],
    [[view,outer,inner],['/ui/view.tsx','/ui/records.ts','/ui/list.ts'],0,'rows={displayRows}'],
  ]) {
    for (const key of ['entityKey','other']) {
      const page=sources[index].replace(rows,'entityKey={'+key+'} '+rows);
      assert.notEqual(page,sources[index]);
      assert.equal(runtimeSignals(sources.with(index,page),files).rows,key==='entityKey',key);
    }
  }
});

test('独立虚拟分页源不能借用普通行或路由守卫的撤权证据',()=>{
  for (const [sources,files,index,binding] of [
    [contextSources,contextFiles,3,'rows={result.rows}'],
    [all,[],1,'rows={displayRows}'],
    [[view,outer,inner],['/ui/view.tsx','/ui/records.ts','/ui/list.ts'],0,'rows={displayRows}'],
  ]) {
    const page=sources[index].replace(binding,binding+' virtualSource={cached}');
    assert.notEqual(page,sources[index]);
    assert.equal(runtimeSignals(sources.with(index,page),files).rows,false);
  }
});
test('共享列表的虚拟源和展示行必须出自同一个受控 Hook 结果',()=>{
  const files=['/ui/view.tsx','/ui/records.ts','/ui/list.ts'];
  const bound=view.replace('rows,loading','rows,virtualSource,loading').replace('rows={displayRows}','rows={displayRows} virtualSource={virtualSource}');
  for(const [source,allowed] of [
    [bound,true],
    [bound.replace('rows,virtualSource,loading','rows,loading'),false],
    [bound.replace('virtualSource={virtualSource}','virtualSource={old}'),false],
    [bound.replace('const displayRows','virtualSource=other; const displayRows'),false],
  ]) assert.equal(runtimeSignals([source,outer,inner],files).rows,allowed,source);
});

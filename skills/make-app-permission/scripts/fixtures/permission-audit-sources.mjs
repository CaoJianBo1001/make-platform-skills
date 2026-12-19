// Shared synthetic inputs for the source recognizers and the real audit CLI.
// These snippets are test data, never application permission implementations.
export const goodFiles = {
    app: `
      export function App() {
        return <AuthGate><MdmPermissionProvider><MdmSchemaProvider><AppRouter /></MdmSchemaProvider></MdmPermissionProvider></AuthGate>;
      }
    `,
    permissionModel: `
      export const DATA_RECORD_READ = 'data.record.read';
      export const DATA_RECORD_CREATE = 'data.record.create';
      export const DATA_RECORD_UPDATE = 'data.record.update';
      export const DATA_RECORD_DELETE = 'data.record.delete';
      export const META_ENTITY_READ = 'meta.entity.read';
      export const META_FIELD_READ = 'meta.field.read';
      export const BUSINESS_RECORD_UPDATE = 'data.record.update';
      function evaluateOperation(access, entityKey, permissionKey) {
        return Boolean(access && entityKey && permissionKey);
      }
      function normalizeFieldAccessStates(fieldAccessValue) {
        const states = Array.isArray(fieldAccessValue) ? fieldAccessValue : [fieldAccessValue];
        return states.filter((state) => typeof state === 'string').map((state) => state.trim());
      }
      function evaluateField(access, entityKey, fieldKey, permissionKey) {
        const fieldAccess = access?.permissions?.[0]?.fieldAccess ?? {};
        const states = normalizeFieldAccessStates(fieldAccess[fieldKey]);
        return Boolean(entityKey && permissionKey && states.length > 0);
      }
      export function canUseEntityOperation(access, entityKey, permissionKey) { return evaluateOperation(access, entityKey, permissionKey); }
      export function canCreateEntityField(access, entityKey, fieldKey) { return evaluateField(access, entityKey, fieldKey, DATA_RECORD_CREATE); }
      export function canReadEntityField(access, entityKey, fieldKey) { return evaluateField(access, entityKey, fieldKey, META_FIELD_READ); }
      export function canUpdateEntityField(access, entityKey, fieldKey) { return evaluateField(access, entityKey, fieldKey, BUSINESS_RECORD_UPDATE); }
      export function creatableFieldKeysForEntity(access, entityKey, fields) { return new Set(fields.map((field) => field.key)); }
      export function visibleFieldsForEntity(access, entityKey, fields) { return fields; }
      export function editableFieldKeysForEntity() { return new Set(['name']); }
    `,
    router: `
      export function AppRouter() { return <Routes><Route path="objects/:objectKey" element={<ObjectRoutePage />} /></Routes>; }
      function ObjectRoutePage() {
        const { objectKey } = useParams();
        const object = findObjectByKey(schema, objectKey);
        if (!object) return <Result status="404" title="not-found" />;
        const canViewEntity = canUseEntityOperation(access, object.entityKey, META_ENTITY_READ);
        if (!canViewEntity) return <Result status="403" title="forbidden" />;
        return <SchemaObjectPage object={object} />;
      }
      function DefaultObjectRedirect() {
        const defaultObjectKey = firstObjectKey(schema);
        if (!defaultObjectKey) return <Result status="403" title="forbidden" />;
        return <Navigate to={'/objects/' + defaultObjectKey} />;
      }
    `,
    page: `
      const { refreshPermissions } = useMdmPermissions();
      const { refreshSchema } = useMakeSchemaEntities();
      const canViewEntity = canUseEntityOperation(access, object.entityKey, META_ENTITY_READ);
      const canReadRecord = canUseEntityOperation(access, object.entityKey, DATA_RECORD_READ);
      const canCreateRecord = canUseEntityOperation(access, object.entityKey, DATA_RECORD_CREATE);
      const canUpdateRecord = canUseEntityOperation(access, object.entityKey, DATA_RECORD_UPDATE);
      const canDeleteRecord = canUseEntityOperation(access, object.entityKey, DATA_RECORD_DELETE);
      const visibleFields = visibleFieldsForEntity(access, object.entityKey, fields);
      const normalizedSchema = { ...object, properties: { ...object.properties, editableFields: object.properties?.editableFields ?? [] } };
      const createSchemaFields = object.properties?.createFields ?? [];
      const creatableFieldKeys = creatableFieldKeysForEntity(access, object.entityKey, createSchemaFields);
      const createFormFields = createSchemaFields.filter((field) => creatableFieldKeys.has(field.key));
      const updateEditableFieldKeys = editableFieldKeysForEntity(access, object.entityKey, visibleFields);
      const recordState = useVirtualResourceItems(key, api, { enabled: canReadRecord });
      const tableRows = canReadRecord ? recordState.items : [];
      function filterDraftByEditableFields(draft) { return Object.fromEntries(Object.entries(draft).filter(([key]) => updateEditableFieldKeys.has(key))); }
      function buildCreatePayload(values) { return Object.fromEntries(Object.entries(values).filter(([key]) => creatableFieldKeys.has(key))); }
      async function submitCreate(values) {
        if (!canUseEntityOperation(access, object.entityKey, DATA_RECORD_CREATE)) throw new Error('forbidden');
        return createRecord(buildCreatePayload(values));
      }
      async function refreshObjectWorkspace() {
        if (canReadRecord) await recordState.refresh();
      }
      async function recoverDeniedAccess() {
        const nextAccess = await refreshPermissions();
        await refreshSchema();
        closeWorkspaceForPermissionChange(nextAccess);
        if (canUseEntityOperation(nextAccess, object.entityKey, DATA_RECORD_READ)) await recordState.refresh();
      }
      <MasterDataToolbar onCreate={canCreateRecord ? openCreate : undefined} />
      <ObjectNavigation object={object} visible={canViewEntity} />
      <MasterDataCanvasTable columns={visibleFields} rows={tableRows} onDataLoad={canReadRecord ? recordState.loadPage : undefined} onCellEditCommit={canUpdateRecord ? commit : undefined} />
      <Detail onEdit={canUpdateRecord ? openEdit : undefined} onDelete={canDeleteRecord ? deleteRecord : undefined} />
    `,
    api: `
      export function createPrincipalPermissionApi(auth) {
        return { fetchPrincipalPermissions: () => auth.api.get('/app/principal/permission') };
      }
    `,
    service: `
      const PRINCIPAL_PERMISSION_PATH = '/iam/v1/principal/permission';
      const makeIamGatewayScope = '/api/make';
      const PRINCIPAL_PERMISSION_TARGET = 'MakeService.GetResource';
      export function registerPrincipalPermissionRoutes(app) {
        app.get('/api/make/app/principal/permission', (req, res) => makeIamClient.getPrincipalPermissions({ headers: req.headers, verifiedIdentity: req.verifiedIdentity }));
      }
      export async function getPrincipalPermissions(context) {
        const appKey = process.env.MAKE_APP_KEY;
        const tenantId = context.verifiedIdentity.tenantId;
        const scope = \`make://\${tenantId}/meta/app/\${appKey}\`;
        const body = { scope };
        const headers = {
          Cookie: context.headers.cookie,
          'X-Forwarded-Host': context.headers.host,
          'X-Make-Target': PRINCIPAL_PERMISSION_TARGET,
        };
        return fetch('http://make-gateway.make-dev' + makeIamGatewayScope + PRINCIPAL_PERMISSION_PATH, { method: 'POST', headers, body: JSON.stringify(body) });
      }
      export function normalizeEntitySchema(entity) {
        return {
          ...entity,
          properties: {
            ...entity.properties,
            fields: Array.isArray(entity.properties?.fields) ? entity.properties.fields : [],
            createFields: Array.isArray(entity.properties?.createFields) ? entity.properties.createFields : [],
          },
        };
      }
    `,
  };

export const page = `
const access = useAccess();
const permits = (entity, operation) => canUseEntityOperation(access, entity, operation);
const readable = permits(entityKey, "data.record.read") && permits(entityKey,"meta.entity.read");
const {rows,loading} = useRecords(entityKey, filter, Boolean(entity) && readable);
const displayRows = useMemo(() => rows.map(formatRow), [rows]);
if (access && (!readable || !entity)) return <AppShell resourceDenied><Alert /></AppShell>;
return <RecordTable rows={displayRows} />;`;

export const view = "import {useRecords} from './records';\n" + page;
export const outer = `import { useList } from './list';
 export const useRecords = (entityKey, filter, enabled = true, options = {}) => {
  const query = useCallback((page, signal) => fetchRows(entityKey, page, signal), [entityKey]);
  return useList(enabled ? query : null, options.size, options);
 };`;
export const inner = `const release = (value) => { value?.controller.abort(); value?.state.virtualSource?.dispose(); };
 export function useList(read: Query | null, size: number) {
  const [snapshot, store] = useState<ListState>();
  const active = useRef<Session>();
  const scope = JSON.stringify([mode, size, contextKey]);
  const key = JSON.stringify([scope, version]);
  const ready = Boolean(read);
  useEffect(() => () => {release(active.current); active.current = undefined;}, [scope, ready]);
  useEffect(() => {
   if (!read) {store(undefined); return;}
   const task = new AbortController();
   void read(page, task.signal).then(result => {
    if (task.signal.aborted) return;
    const next = {result, scopeKey: scope, appliedGeneration: ++generation.current};
    active.current = { controller: new AbortController(), state: next };
    store(next);
   });
   return () => {task.abort();};
  }, [read, key]);
  const current = read && snapshot?.scopeKey === scope && snapshot.appliedGeneration === active.current?.state.appliedGeneration && (keep || snapshot.query === read && snapshot.key === key) ? snapshot : undefined;
  return {rows: current?.result?.records ?? [], virtualSource: current?.virtualSource};
 }`;

export const contextSources = [
 `import { PermissionProvider } from './auth';
 import { routes } from './router';
 export function App(){ return <PermissionProvider><RouterProvider router={routes}/></PermissionProvider>; }`,
 `export const useSession = () => useContext(Access);
 export function PermissionProvider({ children }) {
   const [state, setState] = useState(), [version, advance] = useState(0);
   useEffect(() => {
     const stop = new AbortController();
     setState(undefined);
     (async () => {
       const wire = await api('/principal/permission','GET',undefined,stop.signal);
       if (!isPrincipalPermissionResultValid(wire)) throw new Error('invalid');
       const access = normalizePrincipalPermissionAccess(wire);
       const schema = normalizeSchema(await api('/schema','GET',undefined,stop.signal));
       if (!stop.signal.aborted) {setState({schema,access});}
     })();
     return () => stop.abort();
   }, [version]);
   if (!state) return <Loading/>;
   return <Access.Provider value={{...state,version,refreshPermissions:()=>{setState(undefined);advance(n=>n+1);}}}>{children}</Access.Provider>;
 }
 export function Authorize({ entity, children }) {
   const {access,schema} = useSession();
   if (!schema.entities.some(x=>x.key === entity) || !canUseEntityOperation(access,entity,'meta.entity.read') || !canUseEntityOperation(access,entity,'data.record.read'))
     return <Forbidden/>;
   return children;
 }`,
 `import { Workspace } from './page';
  export const routes=createBrowserRouter([{path:'objects/:entityKey',element:<Workspace/>}]);`,
 `import { Authorize } from './auth';
  import { useItems } from './items';
  export function Workspace(){
    const {entityKey}=useParams();
    return <Authorize entity={entityKey}><Content entityKey={entityKey}/></Authorize>;
  }
  function Content({entityKey}) {
    const result=useItems(entityKey,query);
    return <DataTable rows={result.rows}/>;
  }`,
 `export function useItems(key,query) {
   const [value,update]=useState({rows:[]});
   useEffect(()=>{
    const controller=new AbortController();
    update({rows:[]});
    loadRows(key,'GET',undefined,controller.signal).then(w=>{if (!controller.signal.aborted) update({rows:w.data});});
    return ()=>controller.abort();
   }, [key,query]);
   return value;
 }`,
];

export const mixed = `function Shell() {
    const entries = [{key:'/'}, {key:'/objects/job',entity:'job'},
      ...(manager ? [{key:'/manage',entity:'job'}] : [])]
      .filter(item => !item.entity || schema.entities.some(x => x.key === item.entity)
        && canUseEntityOperation(access,item.entity,'meta.entity.read'));
    return <><nav>{entries.map(row => <NavLink to={row.key}>{row.label}</NavLink>)}</nav>
      <MobileNavigation items={entries} /></>;
  }`;

export function filteredRequestFixture(source,plain) {
  const keys = ['meta.entity.read','meta.field.read','data.record.read','data.record.create',
    'data.record.update','data.record.delete','data.record.bulkUpdate'];
  const expression = "permissionKey in ['" + keys.join("', '") + "']";
  const filtered = source.replace(plain, 'const body = {scope, filter: {expression: ' + JSON.stringify(expression) + '}};')
    .replace('getPrincipalPermissions(req) {', 'getPrincipalPermissions(req, send) {')
    .replace('return fetch(', 'return send(').replace('process.env.MAKE_APP_KEY', '"App"')
    .replace("'X-Forwarded-Host':", "'X-Forwarded-Proto': req.protocol, 'X-Forwarded-Host':");
  const adapter = `
    import {getPrincipalPermissions} from './apps/service/src/app.js';
    const scope = 'make://test/meta/app/App';
    const expression = ${JSON.stringify(expression)};
    const target = {scope, appOrigin:'https://audit.invalid', gatewayOrigin:'http://make-gateway.make-dev', iamRevision:'release-A',
      policyRevision:'rules-1', permissionKeys:${JSON.stringify(keys)}};
    export const currentTarget = () => structuredClone(target);
    export async function exerciseRoute(input, send) {
      return getPrincipalPermissions({...input, verifiedIdentity:{tenantId:'test'}}, send);
    }
    // A synthetic observer for this verifier only. A host must exercise the
    // actual consumer for each key, including on the empty-grant response.
    export function decisions(response) {
      const rows = response.data.permissions;
      return Object.fromEntries(target.permissionKeys.map(key => {
        const selected = rows.filter(row => row.permissionKey === key);
        const observations = selected.map(row => ({consumer:row.resource, allowed:row.effect === 'allow', fields:row.fieldAccess}));
        if (!selected.length) observations.push({consumer:scope, allowed:false});
        return [key, observations];
      }));
    }
    const row = (permissionKey, effect = 'allow') => ({permissionKey, resource:scope, effect, fieldAccess:{}});
    const unrelated = row('iam.role.read');
    const rows = target.permissionKeys.map(key => row(key));
    rows[4].fieldAccess = { title:['readonly','editable'], '*':['hidden'] };
    rows.push({...row('data.record.update','deny'), resource:scope+'/entity/hidden'});
    const capture = (permissions, body) => ({body, response:{code:200,data:{principal:'user:test',scope,permissions}}});
    const pair = permissions => ({
      full:capture(structuredClone(permissions), {scope}),
      filtered:capture(structuredClone(permissions.filter(p=>target.permissionKeys.includes(p.permissionKey))), {scope,filter:{expression}})
    });
    export function comparisons() {
      const pairs = [pair([...rows, unrelated]), pair([])];
      const full = pairs[0].full.response.data.permissions;
      const narrowed = pairs[0].filtered.response.data.permissions;
      /* mutation */
      return {target,pairs};
    }`;
  return {filtered,adapter,expression};
}

export const feedbackFixture = `
    export async function mountAdministratorFeedback({auth, payload, scope}) {
      let contacts = payload?.data?.appAdministrators;
      let active = true;
      let pending;
      if (!Array.isArray(contacts) && typeof auth.getAppAdministrators === 'function') {
        pending = Promise.resolve().then(() => auth.getAppAdministrators()).then(
          value => { if (active) contacts = value; }, () => { if (active) contacts = []; });
      }
      return { snapshot: () => ({ scope, text: active ? '请联系应用管理员授权 ' + (contacts ?? []).map(item => item.name).join('、') : '' }),
        flush: async () => { await pending; }, unmount: () => { active = false; } };
    }
  `;

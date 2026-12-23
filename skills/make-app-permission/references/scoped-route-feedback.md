# Scoped route feedback

Read this when generating or changing App/object/fixed-page guards. This owns layout and permission boundaries, not npm UI semantics. React uses verified `MakeAppPermissionNotice` through the shared host adapter in `makeui/references/permission-feedback.md`; that reference owns install/CSS/props and release readiness. Keep existing non-React feedback helpers compatible.

## Mounting boundary

- Auth/permission/Schema loading must complete before business routes can run. Fail closed on load errors, but do not describe an unavailable service as denied permission.
- The App guard sits **outside** the shell. After successful loading, use all authorized objects **and authorized fixed pages** to decide whether an App entry exists. No authorized entry uses App-scope full-page feedback and mounts no business routes.
- If any authorized entry exists, the shell sits **outside** object/fixed-route guards. A denied destination replaces the **entire business content slot**, keeping the global identity header and authorized navigation (desktop sidebar or the host's mobile navigation). Unmount the business title, toolbar, search, statistics, table headers, rows, forms and dialogs; do not leave a disabled or empty business shell around the feedback.
- Never infer an App-wide denial from the current object's absence, a record 403, or `data.record.read=false`. Never mount the shell only inside the allowed business page and return a standalone resource panel from the router.
- Reuse authorized Schema/navigation data to build the shell independently of the denied object. Do not request denied records to obtain shell metadata or administrator help; do not expose the unavailable object's name/fields from stale or untrimmed Schema.
- On resource denial, unmount the target's loaders and AI surfaces such as “summarize this record”. App-level features follow their own access gates. In Apps that integrate the shared `MakeAppAssistantEntry`, keep it in the stable shell outside the object guard while App access holds. The package resolves Agent availability independently. Update its [page context](../../make-ai-assistant/references/make-app-host-integration.md#app-与身份) as soon as the target becomes unavailable.
- Metadata/field authorization does not require keeping business headers mounted. If object-wide record read is denied locally, revoked on refresh or explicitly refused by the backend, replace that object's entire record-reading content. Keep denial state outside the replaced business subtree, keyed by identity/App/target/access generation, so unmounting does not reset it and cause a fetch loop. Ignore stale target responses and clear cached records/counts/selections. This is resource denial, not App denial.
- Only an object/page read refusal replaces the business content. A rejected save/export/create remains operation feedback, preserving allowed input. Independent create-only routes use their own operation/field requirements, not a blanket record-read gate.

### 识别拒读范围

- 页面停留且未收到可信变更信号时，不要求主动清屏、轮询或逐次点击重查 IAM。纯本地操作仍受当前授权和数据时效约束。整页重载须重新验权，每次实际读写仍由 Service 和后端按原合同校验。收到可信撤权信号或已分类的接口拒绝时立即按范围处理，不能等待用户刷新。
- 新的权威普通 Schema 缺对象时停用旧对象入口和依赖内容。已确认撤销 `meta.entity.read` 时移除对应导航。仅撤销对象级 `data.record.read` 时保留有权导航和独立新建资格。单条记录 404、未知 403、网络故障和写入失败都不能推导为对象撤权。
- 只有授权合同明确拒绝单条记录时才限定到该记录。按当前访问代次、对象和记录标识隔离，立即清除详情、列表副本、预览、选择和相关缓存，在途响应及批量操作按最新范围再过滤。不得复用能泄露旧值的总数和统计。
- 无法确认拒绝粒度时，先阻断受影响的业务内容，按已验证的合同恢复。不要仅凭请求路径包含记录 ID 就缩小拒绝范围，也不能据此推断全应用无权。

### 字段拒读

普通业务读取中，`scope: 'resource'` 只指定反馈位置。仅当接口合同和原请求能确认对象与具体被撤字段时，才按字段收窄。单凭 `meta.field.read`、空值或响应缺列不能定位被撤字段。已确认拒读但范围不明时，暂停受影响读取并清除不再可信的数据，提供[显式复核](ui-permission-runtime.md#refresh-generation)，不写入对象拒读标记。

立即停用被撤字段的展示、搜索和筛选，清除旧值及依赖它的查询结果、详情副本、计数和缓存，阻止在途结果回填。只保留可独立证明仍获授权且有效的内容。不能自动删除条件、扩大查询或重放请求。复核恢复后若原条件已不可用，须由用户确认新查询。对象已拒读时，字段分支不得解除阻断。

### 迟到的对象拒读

请求发出时将 `recordAccess.onDenied` 绑定到原对象和授权代次。共享请求层确认权限拒绝后，在页面卸载和查询序号判断之前按范围处理。旧业务数据不得回填，但同代次的明确拒读仍须生效。

下例处理普通列表的对象与字段拒读。宿主的 `classify` 绑定发出时的原始查询，按已核实的接口合同返回对象拒读或字段拒读及有效字段键，无法确认时返回空。不能用回调到达时的搜索条件推断范围。示例中的 `kind` 和 `keys` 属于宿主内部结果。单条记录和写操作仍按各自的拒绝范围处理。

```js
function bindReadDenial(entityKey, classify) {
  const owner = currentAccess();
  return ({ payload }) => {
    if (!owner || currentAccess() !== owner) return;
    const scope = classify(entityKey, payload);
    const keys = scope?.kind === 'field' && scope.keys;
    if (Array.isArray(keys) && keys.length && keys.every(key => typeof key === 'string' && key.trim())) {
      owner.blockFields(entityKey, keys);
    } else {
      if (scope?.kind === 'object') owner.blockRead(entityKey);
      else owner.suspendRead(entityKey);
      owner.clearData(entityKey);
    }
    owner.notify();
  };
}
```

示例复用宿主的权限状态。每个会话及授权代次使用独立且稳定的 `owner`，切菜单和普通刷新不更换它，失效时立即解除绑定。`blockFields` 同步完成上述字段收窄和清理。`suspendRead` 停止读取直至复核成功，下例用 `suspended` 表示该状态，复用已有手动复核入口。先完成阻断与清理再通知视图。

## React composition example

`AppPermissionFeedback` uses the [host adapter](../../makeui/references/permission-feedback.md#host-contact-adapter-example). Always supply `feedbackProps.onRetry` and keep any retry status current. Set `feedbackProps.denial` once per confirmed denial with `createPermissionHelp(auth, contextKey, payload)` above the responsive layout.

`route` comes from the host's tested resolver. Only explicit permission denial yields `forbidden`. Metadata allowed but Schema missing yields `unavailable`. For this record-reading destination, `recordAccess` combines current permission with classified request denial above the business page. Other routes use their own required permissions.

`appAccessReady` covers App-level checks for the current authenticated session. This example covers record-reading pages. `route.kind === "allowed"` requires membership in the current Schema and `meta.entity.read`. The host binds its record-read decision to the same entity and session-specific access generation. These are local state fields, not new API parameters. Object navigation and object-only permission checks update the guarded content and the optional assistant's page context within the mounted shell.

```jsx
function isCurrentRead(route, recordAccess) {
  return route.kind === "allowed" && route.entity?.key &&
    route.entity.key === recordAccess?.entityKey &&
    route.generation != null && route.generation === recordAccess.generation;
}

function AppRouter({ appAccessReady, hasAuthorizedEntry, authorizedNavigation, assistantEntry, route, recordAccess, feedbackProps, navigate }) {
  if (!appAccessReady) return <AccessLoadingOrError />;
  if (!hasAuthorizedEntry) {
    return feedbackProps?.denial ? <AppPermissionFeedback {...feedbackProps} variant="page" scope="app" /> : <AccessLoadingOrError />;
  }
  const readable = isCurrentRead(route, recordAccess) && recordAccess.kind === "allowed";
  return (
    <AppShell navigation={authorizedNavigation} title={readable ? route.entity.name : undefined}>
      {assistantEntry}
      <ObjectRouteGuard route={route} recordAccess={recordAccess} feedbackProps={feedbackProps} navigate={navigate} />
    </AppShell>
  );
}

function ObjectRouteGuard({ route, recordAccess, feedbackProps, navigate }) {
  const current = isCurrentRead(route, recordAccess);
  if (route.kind === "forbidden" || (current && recordAccess.kind === "forbidden")) {
    return <ResourceFeedback>
      {feedbackProps?.denial ? <AppPermissionFeedback {...feedbackProps} variant="inline" scope="resource" /> : <AccessLoadingOrError />}
      <button type="button" onClick={navigate}>返回可访问页面</button>
    </ResourceFeedback>;
  }
  if (route.kind === "unavailable" || route.kind === "not-found" || (current && recordAccess.kind === "suspended")) {
    return <PageUnavailable onRetry={feedbackProps.onRetry} />;
  }
  if (!current || recordAccess.kind !== "allowed") return <AccessLoadingOrError />;
  return <ObjectPage entity={route.entity} onReadDenied={recordAccess.onDenied} />;
}
```

`AppShell` receives the host's authorized navigation and current identity, not the denied object's data hook. `ResourceFeedback` is an existing or thin host content wrapper, not a new permission engine; its host-owned return action navigates only to an authorized target. Return/account actions are not npm component props. The feedback wrapper fills its content region, never `100vw/100vh` or another full-viewport overlay that hides the shell. `ObjectPage` includes all object-specific business UI and separately checks reads/mutations. If an object title/breadcrumb/toolbar is supplied through a shell slot, clear that business slot on denial too; it is not part of the retained global identity header. Its `onReadDenied` reports only a classified read refusal to the parent owner; a save/export denial must not call it. Do not put this guard inside a table body or retain a business header above it. Never have the npm component guess DOM selectors or remove host siblings.

A current read refusal remains latched until an explicit access refresh; do not remount the business page merely because its query state was cleared. Refresh reloads permission and permission-trimmed Schema in one generation before resolving the same URL again. Invalidate stale target requests/data; do not reuse an old allow after refresh fails. Do not auto-redirect an explicitly denied URL without displaying its scoped feedback.

The host sets `retryStatus="checking"` while that generation is loading, `denied` only for an explicit refusal and `error` for a failed check. Set `restored` only after permission and Schema have completed successfully for the same identity/App generation. Operation recovery enables a user action; it never replays the rejected mutation. Known permission denial belongs in its scoped feedback, not a duplicate generic network-error card; unrelated structured request errors keep the independent error outlet.

## Required behavioral acceptance

Use the host's existing browser/component test stack with isolated permission/Schema fixtures. Assert the rendered tree and protected-request counter, not merely `scope="resource"` or a helper call:

1. At least one authorized entry, direct URL to a denied object/fixed page: authorized navigation/global identity header remain visible, feedback fills the business content region, business title/search/toolbar/statistics/table headers/forms/dialogs are absent, denied business requests are zero, denied metadata is absent. Test a non-table/card layout too.
2. Navigation and return actions reach an authorized page; they do not retry the denied destination. Missing administrator contacts keep generic feedback without losing navigation. For `unavailable`, `not-found` and `suspended` without a denial event, verify the retry callback is available and no administrator lookup or protected read starts on mount.
3. Grant then refresh: permission -> Schema -> authorized data request, resolving the original URL. A failed refresh never loads protected data.
4. Post-load object read revocation or an object-wide read 403: unmount the entire affected business content, remove cached records/counts/selections, and reject late responses without remount/fetch loops; retain authorized navigation/global identity header and access to another allowed destination. The rejecting request itself is not a forbidden subsequent request. Full-page App denial is permitted only when no authorized entry remains.
   - 在真实组件中挂起 A 的首读，切到 B 再回 A，第二次读取成功后才交付首读的明确拒绝。分别测 HTTP 403 和 HTTP 200 内的业务 403。A 的行、总数、详情和选择立即消失，后续受保护请求为零。停在 B 时只清 A，切回 A 仍拒读。切换会话或完成新一代授权后，旧拒绝不得影响新内容。
   - 对照静置、整页重载和下一次真实业务请求。静置无信号不增加授权请求。重载后已拒读的对象不得恢复旧数据。保留旧页面授权发起下一次读取时，核对 Service 拒绝后下游数据请求为零，或由权威数据接口直接拒绝。按 [SDK 复查验收](../../make-app-auth/references/request-adapter.md#tests)核对网络响应和应用收到拒绝之间的差异。
5. No authorized object or fixed page: App-scope feedback, no shell/business route or protected request.
   - Compile the controller and both feedback expressions verbatim. With a missing denial event, both denied branches must remain blocked without throwing or starting protected reads. Only the resource branch retains authorized navigation.
6. For a record-read-only denial, check the same object name separately in the authorized navigation and the desktop/phone title slot. It stays in navigation and disappears from the title. Unknown 403, 401 and service failures are not permission denial. Operation-only refusal keeps the business page and allowed draft, and recovery never replays the mutation.
7. For Apps with the shared assistant, run the [Agent navigation and 403 scenarios](../../make-ai-assistant/references/testing-and-pitfalls.md#对象权限与全局对话) with the host router and the package entry.
8. 先显示两列并按其中一列搜索。只撤该字段，保留记录读权。以粒度不明及整对象拒读作对照。检查被撤值、依赖结果和迟到回包均不可见，自动修改条件及重发次数为零。字段复核失败仍阻断，成功后可按新授权查看其余字段，不需重新授予对象读权。

Missing these runtime assertions is a delivery blocker even if a static audit passes. Existing Apps do not inherit this behavior automatically; the generation guidance affects Apps using this Skill version, and older Apps require regeneration or a scoped migration.

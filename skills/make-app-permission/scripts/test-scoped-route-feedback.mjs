import test from 'node:test';
import assert from 'node:assert/strict';
import { auditScopedRouteFeedback } from './scoped-route-feedback-audit.mjs';

const route = { file: 'router/AppRouter.jsx', source: 'function AppRouter() { return <ForbiddenPanel scope="resource" />; }' };
for (const component of ['MakeAppPermissionNotice', 'AppPermissionFeedback']) {
  test(`${component} cannot replace the root shell for resource denial`, () => {
    const source = `import { MakeAppPermissionNotice } from '@qfei-design/make-app-observability/react'; function AppRouter() { return <${component} variant="inline" scope="resource" />; }`;
    assert.match(auditScopedRouteFeedback([{ ...route, source }])[0], /resource_route_shell_unverified/u);
  });
  test(`${component} inside the shell is accepted as a static signal only`, () => {
    assert.deepEqual(auditScopedRouteFeedback([{ ...route, source: `<AppShell><${component} scope="resource" /></AppShell>` }]), []);
  });
}
test('resource feedback before shell mounting is unverified', () => {
  assert.match(auditScopedRouteFeedback([route])[0], /resource_route_shell_unverified/u);
});
test('a parent application shell is accepted', () => {
  assert.deepEqual(auditScopedRouteFeedback([route, { file: 'App.jsx', source: '<AppShell><AppRouter /></AppShell>' }]), []);
});
test('a content-scoped feedback wrapper is accepted', () => {
  assert.deepEqual(auditScopedRouteFeedback([{ ...route, source: '<WorkspaceLayout><ForbiddenPanel scope="resource" /></WorkspaceLayout>' }]), []);
});
test('full-App denial does not require a shell', () => {
  assert.deepEqual(auditScopedRouteFeedback([{ ...route, source: '<ForbiddenPanel scope="app" />' }]), []);
});
test('a shell belonging to a business page does not prove root route retention', () => {
  assert.equal(auditScopedRouteFeedback([route, { file: 'BusinessPage.jsx', source: '<AppShell><BusinessPage /></AppShell>' }]).length, 1);
});
test('normal business shell in a later return cannot hide an earlier denied return', () => {
  assert.equal(auditScopedRouteFeedback([{ ...route, source: route.source + ' function Allowed() { return <AppShell><BusinessPage /></AppShell>; }' }]).length, 1);
});
test('named children must be imported from the correct module and every use must stay inside the shell',()=>{
  const child={file:'src/list.tsx',source:'export function Orders() { return <Feedback scope="resource"/>; }'};
  const parent={file:'src/page.tsx',source:"import {Orders} from './list'; function Page(){ return <AppShell><Orders /></AppShell>; }"};
  assert.deepEqual(auditScopedRouteFeedback([child,parent]),[]);
  for(const source of [parent.source.replace('./list','./unrelated'),parent.source+'function Leak(){return <Orders/>;}',
    parent.source.replace('<Orders />','{/* <Orders /> */}')]){
    assert.equal(auditScopedRouteFeedback([child,{...parent,source}]).length,1);
  }
});
test('isolated JSX fragment must only be consumed inside the shell',()=>{
  const source='function App(){ const notice=denied && <Notice scope="resource"/>; return <AppShell>{notice}</AppShell>; }';
  assert.deepEqual(auditScopedRouteFeedback([{...route,source}]),[]);
  assert.equal(auditScopedRouteFeedback([{...route,source:source.replace('return <AppShell>', 'if (standalone) return notice; return <AppShell>')}]).length,1);
});
test('a sibling dialog is covered only when the same return always mounts its shell',()=>{
  const source='function App(){ return <><AppShell>Page</AppShell>{open && <Modal><Notice scope="resource"/></Modal>}</>; }';
  assert.deepEqual(auditScopedRouteFeedback([{...route,source}]),[]);
  for(const broken of [source.replace('<AppShell>','{enabled && <AppShell>').replace('</AppShell>','</AppShell>}'),
    source.replace('{open','</>; return <>{open')]){
    assert.equal(auditScopedRouteFeedback([{...route,source:broken}]).length,1);
  }
});
test('two levels of named components must both be bound and always rendered under a shell',()=>{
  const child={file:'wallet.tsx',source:'export function Wallet(){return <Feedback scope="resource"/>;}'};
  const editor={file:'edit.tsx',source:"import {Wallet} from './wallet'; export function Editor(){return <Wallet/>;}"};
  const app={file:'app.tsx',source:"import {Editor} from './edit'; function App(){return <AppShell><Editor/></AppShell>;}"};
  assert.deepEqual(auditScopedRouteFeedback([child,editor,app]),[]);
  assert.equal(auditScopedRouteFeedback([child,editor,{...app,source:app.source+'function Extra(){return <Editor/>;}'}]).length,1);
});
test('a wrapped import cannot hide same-module rendering outside the shell',()=>{
  const child={file:'src/list.tsx',source:'export function Orders(){return <Feedback scope="resource"/>;}'};
  const parent={file:'src/page.tsx',source:"import {Orders} from './list'; function Page(){return <AppShell><Orders/></AppShell>;}"};
  for (const extra of ['export function Standalone(){return <Orders/>;}','export const PublicPage=Orders;']) {
    assert.equal(auditScopedRouteFeedback([{...child,source:child.source+extra},parent]).length,1);
  }
  assert.deepEqual(auditScopedRouteFeedback([{...child,source:child.source+'function Page(){return <AppShell><Orders/></AppShell>;}'},parent]),[]);
});

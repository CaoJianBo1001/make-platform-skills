import test from 'node:test';
import assert from 'node:assert/strict';
import {verifyDeniedPage} from '../skills/make-app-permission/scripts/fixed-service-conformance.mjs';
import {navigationEvidence} from '../skills/make-app-permission/scripts/permission-navigation-signals.mjs';

test('拒绝页面保留有权入口并隐藏被拒绝的入口',()=>{
  const check=links=>verifyDeniedPage({
    querySelector:s=>s==='header'?{textContent:'User'}:s==='[data-scope="resource"]',
    querySelectorAll:s=>s==='nav a'?links.map(link=>({getAttribute:()=>link})):[],
  },'User','/list','/teams');
  check(['/','/list']);
  for(const links of [['/'],['/','/list','/teams']])
    assert.throws(()=>check(links),/navigation does not match grants/);
});

test('同一菜单的两个未授权调用点均须报告，包括导入别名',()=>{
  const panel={file:'/src/Panel.tsx',source:'export function Panel({items}){return <Menu items={items}/>;}'};
  for(const name of ['Panel','Phone']){
    const source=`import {Panel,Panel as Phone} from './Panel';
      function View({mobile,compact,all}){return mobile
        ? <${name} items={compact}/>
        : <Panel items={all}/>;}`;
    const result=navigationEvidence([panel,{file:'/src/View.tsx',source}]);
    assert.deepEqual(result.missingGates.map(site=>site.line),[3,4]);
  }
});

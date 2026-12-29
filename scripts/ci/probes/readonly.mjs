// Synthetic sources consumed by the distributed audit. No request leaves the fixture.
const options = "{ method: 'POST', target: 'MakeService.UpdateResource', body }";
const preset = "gateway.requestJson(context, '/preset/v1/entity', ";
const save = 'export const saveView = (gateway, context, body) => ';

function tabs(binding, tag) {
  return `import React from 'react';
    ${binding}
    export function AnalysisTabs() {
      const [items, setItems] = React.useState([{key:'q1',label:'Q1'}, {key:'q2',label:'Q2'}]);
      return <${tag} type="editable-card" hideAdd items={items} onEdit={(key, action) => {
        if (action === 'remove') setItems(old => old.filter(item => item.key !== key));
      }} />;
    }`;
}
const namedTabs = tabs("import { Tabs } from 'antd';", 'Tabs');

function reset(name) {
  return `import {${name === 'useState' ? name : 'useState as ' + name}} from 'react';
    export const Selection = () => {
      const [rowData, setRowData] = ${name}([]);
      return <button onClick={() => setRowData([])}>Reset</button>;
    };`;
}

// Keep both samples of each pair on the same host with the same dependencies.
export const readOnlyPairs = [
  [
    'preset.inline',
    'preset.options',
    'serviceExample',
    save + preset + options + ');',
    save + '{ const options = ' + options + '; return ' + preset + 'options); };',
  ],
  [
    'cache.local',
    'cache.member',
    'serviceExample',
    'const records = new Map(); export function invalidate(id) { records.delete(id); }',
    'export class QueryCache { records = new Map(); invalidate(id) { this.records.delete(id); } }',
  ],
  [
    'foundation.tabs',
    'foundation.make-tabs',
    'foundationExample',
    namedTabs,
    tabs("import { MakeTabs } from './foundation';", 'MakeTabs'),
  ],
  ['tabs.named', 'tabs.namespace', 'uiExample', namedTabs, tabs("import * as antd from 'antd';", 'antd.Tabs')],
  ['state.direct', 'state.alias', 'uiExample', reset('useState'), reset('useReactState')],
];

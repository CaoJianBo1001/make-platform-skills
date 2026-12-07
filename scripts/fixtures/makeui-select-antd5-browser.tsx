import { ConfigProvider, Select, version } from 'antd';
import { createRoot } from 'react-dom/client';
import { assertSelectTriggerSpacing } from '../../skills/makeui/assets/record-page-patterns/select-trigger-browser-acceptance.mjs';

const options = [{ value: 'operations', label: '运营' }];

function LegacySelectFixture() {
  return <ConfigProvider theme={{ token: { motion: false } }}>
    <main data-antd5-version={version} style={{ display: 'flex', gap: 24, padding: 24 }}>
      <Select aria-label="业务线" className="legacy-select-under-test" placeholder="请选择业务线"
        options={options} style={{ width: 220 }} />
      <Select aria-label="业务线基准" className="legacy-select-reference" placeholder="请选择业务线"
        options={options} style={{ width: 220 }} />
    </main>
  </ConfigProvider>;
}

function fixtureElement(root: ParentNode, selector: string) {
  const element = root.querySelector(selector);
  if (!element) throw new Error(`AntD 5 fixture is missing ${selector}`);
  return element;
}

function readLegacySelect(rootClass: string) {
  const trigger = fixtureElement(document, `.${rootClass}`);
  // The pinned AntD 5 release paints its border on an inner selector and keeps the arrow as a sibling.
  const border = fixtureElement(trigger, '.ant-select-selector');
  const content = fixtureElement(border, '.ant-select-selection-placeholder');
  const arrow = fixtureElement(trigger, '.ant-select-arrow svg');
  return { trigger, border, content, affixes: [arrow] };
}

function checkLegacySelectTrigger() {
  return assertSelectTriggerSpacing({
    actual: readLegacySelect('legacy-select-under-test'),
    reference: readLegacySelect('legacy-select-reference'),
  });
}

createRoot(fixtureElement(document, '#app')).render(<LegacySelectFixture />);
Object.assign(window, { checkLegacySelectTrigger });

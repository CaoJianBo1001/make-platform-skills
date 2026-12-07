import { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ConfigProvider, Select } from 'antd';
import { ChevronDown, LoaderCircle } from 'lucide-react';
import { MakeDesignProvider, MakeRecordSurface } from '../../skills/makeui/assets/antd-foundation/index';
import { toFoundationDesign } from '../../skills/makeui/assets/design-plan/antd.mjs';
import type { DesignPlan } from '../../skills/makeui/assets/design-plan/contract.mjs';
import { assertOpenedRecordDetail } from '../../skills/makeui/assets/record-page-patterns/record-detail-browser-acceptance.mjs';
import { assertSelectTriggerSpacing } from '../../skills/makeui/assets/record-page-patterns/select-trigger-browser-acceptance.mjs';
import type { SelectTriggerSpacing } from '../../skills/makeui/assets/record-page-patterns/select-trigger-browser-acceptance.mjs';

const query = new URLSearchParams(location.search);
const mountInList = query.get('mount') === 'scroll';
const wide = query.get('detail') === 'wide';
const plan: DesignPlan = {
  contract: 'makedesign-plan/v1',
  provenance: { style: 'antd' },
  appearance: {
    theme: 'light', icon: 'default', motion: query.get('field') === 'loading' ? 'system' : 'reduced',
    colors: { accent: '#245dec', bg: '#f4f6fb', surface: '#ffffff', fg: '#242c3a' },
    metrics: {}, controls: {}, typography: {},
  },
  layout: {
    navigation: { mode: 'single', widths: {} },
    detail: { mode: wide ? 'wide-drawer' : 'drawer', widths: { drawer: '50%', wideDrawer: '88%' } },
    presentation: 'native',
    surface: 'flat',
  },
  requiredCapabilities: [],
};
const design = toFoundationDesign(plan);
const records = Array.from({ length: 32 }, (_, index) => index + 1);
const options = [{ value: 'open', label: '跟进中' }, { value: 'archived', label: '归档' }];
const longLabel = '长期项目业务线（需要预留足够空间避免覆盖选择器尾部操作）';
const triggerOptions = [...options, { value: 'long', label: longLabel }];
const popupHost = document.querySelector<HTMLElement>('#popup-host')!;

function PaddedInputFixture() {
  return <main dir={query.get('direction') === 'rtl' ? 'rtl' : 'ltr'} style={{ padding: 24, display: 'flex', gap: 24 }}>
    {['select-under-test', 'select-reference'].map(root =>
      <div key={root} className={root} style={{
        width: 180, height: 32, border: '1px solid', position: 'relative', boxSizing: 'border-box',
      }}>
        <input aria-label="搜索业务线" className="select-value" defaultValue={longLabel} style={{
          width: '100%', height: '100%', border: 0, boxSizing: 'border-box', paddingInline: '8px 36px',
        }} />
        <span className="select-arrow" style={{ position: 'absolute', insetInlineEnd: 10, top: 9, display: 'flex' }}>
          <ChevronDown size={12} />
        </span>
      </div>,
    )}
  </main>;
}

function SelectTriggerFixture() {
  const field = query.get('field');
  const multiple = field === 'multiple';
  const value = multiple ? ['long', 'open'] : field ? 'long' : undefined;
  const extraAffix = query.has('two-icons');
  if (field === 'padded-input') return <PaddedInputFixture />;
  return <MakeDesignProvider design={design}>
    <ConfigProvider direction={query.get('direction') === 'rtl' ? 'rtl' : 'ltr'}>
      <main style={{ padding: 24, display: 'flex', alignItems: 'start', gap: 24 }}>
        {['select-under-test', 'select-reference'].map((root, index) =>
          <Select key={root} aria-label={index ? '业务线基准' : '业务线'} options={triggerOptions}
            mode={multiple ? 'multiple' : undefined} defaultValue={value} allowClear={field !== 'loading'}
            loading={field === 'loading'}
            placeholder="请选择业务线"
            status={field === 'error' ? 'error' : undefined} disabled={field === 'disabled'}
            style={{ width: query.get('field') ? 180 : 264 }}
            suffix={extraAffix ? <span style={{ display: 'flex', gap: 4 }}>
              <LoaderCircle size={12} /><ChevronDown className="select-chevron" size={12} />
            </span> : undefined}
            classNames={{ root, content: 'select-value', suffix: 'select-arrow', clear: 'select-clear' }} />,
        )}
      </main>
    </ConfigProvider>
  </MakeDesignProvider>;
}

function Fixture() {
  const list = useRef<HTMLDivElement>(null);
  const drawerLayer = useRef<HTMLDivElement>(null);
  const [record, setRecord] = useState<number>();
  const [status, setStatus] = useState('open');
  return <MakeDesignProvider design={design}>
    <ConfigProvider getPopupContainer={() => popupHost}>
      <main id="record-shell" ref={drawerLayer}
        style={{ position: 'relative', width: 'min(920px, calc(100% - 32px))', height: 380, margin: '48px auto' }}>
        <div id="record-list" ref={list} aria-label="记录列表" tabIndex={0}
          style={{ position: 'relative', overflow: 'auto', height: '100%', background: '#f4f6fb' }}>
          {records.map(id => <button key={id} type="button" onClick={() => setRecord(id)} style={{
            display: 'block', height: 36, width: '100%', textAlign: 'left', paddingInline: 16,
          }}>打开记录 {id}</button>)}
        </div>
        <MakeRecordSurface
          drawerContainer={(mountInList ? list : drawerLayer).current ?? undefined}
          mode="detail"
          open={record !== undefined}
          title={`记录 ${record ?? ''}`}
          onClose={() => setRecord(undefined)}
        >
          <section id="detail-content" aria-label="记录详情字段" style={{
            boxSizing: 'border-box', padding: 16, height: '100%', display: 'flex',
            flexDirection: 'column', justifyContent: 'space-between',
          }}>
            <p>合同编号 CT-{record}</p>
            <label>记录状态 <Select aria-label="记录状态" value={status} onChange={setStatus} className="record-status-trigger"
              virtual={false} options={options} style={{ width: 146 }} placement="bottomLeft"
              classNames={{ popup: { root: 'record-status-popup' } }} /></label>
          </section>
        </MakeRecordSurface>
      </main>
      <output id="record-status" aria-label="当前状态">{options.find(item => item.value === status)?.label}</output>
    </ConfigProvider>
  </MakeDesignProvider>;
}

createRoot(document.querySelector('#app')!).render(
  query.get('scenario') === 'select-trigger' ? <SelectTriggerFixture /> : <Fixture />,
);

async function checkLocalDrawer() {
  const container = document.querySelector<HTMLElement>('#record-shell')!;
  const surface = document.querySelector<HTMLElement>('.makeui-record-mode-detail')!;
  const content = document.querySelector<HTMLElement>('#detail-content')!;
  const closeButton = surface.querySelector<HTMLElement>('button[aria-label="关闭"]')!;
  const { left, right } = container.getBoundingClientRect();
  return assertOpenedRecordDetail({
    design: plan, presentation: 'desktop', surface, content,
    expectedBounds: { left, right }, localViewport: { container, closeButton },
  });
}

type Affix = 'arrow' | 'clear';

function selectGeometry(root: string, affix: Affix) {
  const trigger = document.querySelector(`.${root}`)!;
  const slot = trigger.querySelector(`.select-${affix}`)!;
  const icons = Array.from(slot.querySelectorAll('svg'));
  return {
    trigger,
    content: trigger.querySelector('.select-value')!,
    affixes: query.get('field') === 'loading' ? icons.map(icon => ({ icon, slot })) : icons,
  };
}

function checkSelectTrigger(affix: Affix = 'arrow', minimum?: SelectTriggerSpacing) {
  const actual = selectGeometry('select-under-test', affix);
  return minimum
    ? assertSelectTriggerSpacing({ actual, minimum })
    : assertSelectTriggerSpacing({ actual, reference: selectGeometry('select-reference', affix) });
}

function readClearReference() {
  const actual = selectGeometry('select-reference', 'clear');
  return assertSelectTriggerSpacing({ actual, minimum: { endInset: 1, contentGap: 1 } });
}

Object.assign(window, { checkLocalDrawer, checkSelectTrigger, readClearReference });

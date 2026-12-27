/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { I18nextProvider } from 'react-i18next';
import { i18n, initializeI18n, loadLocale } from '@/core/i18n/i18n';
import type { MetricPlan } from '@/platform/perses';
import zh from '@/assets/i18n/explore/zh-cn.json';
import { ExploreMetricPlanEditor } from './explore-metric-plan-editor';
beforeAll(async () => {
  await initializeI18n();
  await loadLocale('en-US');
});
afterEach(cleanup);
function Harness({ initial }: { initial: MetricPlan }) {
  const [plan, onChange] = useState(initial);
  const [activeRef, onActiveRefChange] = useState('a');
  return (
    <I18nextProvider i18n={i18n}>
      <ExploreMetricPlanEditor {...{ plan, onChange, activeRef, onActiveRefChange }} />
    </I18nextProvider>
  );
}
it('keeps source references stable and exposes unresolved formula after deleting its source', () => {
  render(
    <Harness
      initial={{
        version: 1,
        queries: [
          { refId: 'a', metric: 'cpu' },
          { refId: 'b', metric: 'memory' }
        ],
        formulas: [{ id: 'f1', expression: 'a / b' }]
      }}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: 'Remove query a' }));
  expect(screen.getByLabelText('Metric b')).toHaveValue('memory');
  expect(screen.getByRole('alert')).toHaveTextContent('Unknown query reference: a');
  fireEvent.click(screen.getByRole('button', { name: 'Add query' }));
  expect(screen.getByLabelText('Metric c')).toHaveValue('');
  expect(screen.getByLabelText('Formula f1')).toHaveValue('a / b');
});
it('preserves final source, adds a formula, and caps authoring without submitting', () => {
  render(<Harness initial={{ version: 1, queries: [{ refId: 'a', metric: 'cpu' }], formulas: [] }} />);
  expect(screen.getByRole('button', { name: 'Remove query a' })).toBeDisabled();
  for (let index = 0; index < 4; index++) fireEvent.click(screen.getByRole('button', { name: 'Add formula' }));
  expect(screen.getByRole('button', { name: 'Add formula' })).toBeDisabled();
  expect(screen.getByLabelText('Formula f1')).toHaveValue('a');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
it('reports URL size overflow without throwing or committing the oversized plan', () => {
  const initial: MetricPlan = {
    version: 1,
    queries: [
      { refId: 'a', metric: 'cpu', metricFilter: '%'.repeat(1024) },
      { refId: 'b', metric: 'memory', metricFilter: '%'.repeat(900) }
    ],
    formulas: []
  };
  render(<Harness initial={initial} />);
  fireEvent.change(screen.getByLabelText('Metric a'), { target: { value: '%'.repeat(256) } });
  expect(screen.getByRole('alert')).toHaveTextContent('too large');
});
it('opens label discovery beside the inline filter without opening advanced options', async () => {
  render(
    <I18nextProvider i18n={i18n}>
      <ExploreMetricPlanEditor
        plan={{ version: 1, queries: [{ refId: 'a', metric: 'cpu' }], formulas: [] }}
        onChange={() => {}}
        activeRef="a"
        onActiveRefChange={() => {}}
        labelKeys={{ state: 'ready', items: ['host'], truncated: false }}
      />
    </I18nextProvider>
  );
  expect(screen.queryByRole('combobox', { name: 'Label key' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Labels for query a' }));
  expect(await screen.findByRole('combobox', { name: 'Label key' })).toBeInTheDocument();
  expect(screen.getByLabelText(i18n.t('explore.metricComposition.options', { ref: 'a' }))).toHaveAttribute(
    'aria-expanded',
    'false'
  );
});
it('shows both persisted aggregation stages and the outer output step', () => {
  render(
    <Harness
      initial={{
        version: 1,
        queries: [
          {
            refId: 'a',
            metric: 'cpu',
            step: '1800',
            rollup: { aggregation: 'avg', intervalSeconds: 300 },
            nestedRollup: { aggregation: 'max', intervalSeconds: 1800 }
          }
        ],
        formulas: []
      }}
    />
  );
  fireEvent.click(screen.getByLabelText(i18n.t('explore.metricComposition.options', { ref: 'a' })));
  expect(screen.getByRole('combobox', { name: 'a Second time aggregation' })).toBeInTheDocument();
  expect(screen.getByRole('combobox', { name: 'a Second interval' })).toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: 'a Step (seconds)' })).toHaveValue('1800');
});
it('keeps source controls stable when label discovery ownership changes before removal', async () => {
  const plan: MetricPlan = {
    version: 1,
    queries: [
      { refId: 'a', metric: 'cpu' },
      { refId: 'b', metric: 'memory' }
    ],
    formulas: []
  };
  const change = vi.fn();
  const active = vi.fn();
  const props = {
    plan,
    onChange: change,
    onActiveRefChange: active,
    labelKeys: { state: 'ready' as const, items: ['host'], truncated: false }
  };
  const view = render(
    <I18nextProvider i18n={i18n}>
      <ExploreMetricPlanEditor {...props} activeRef="a" />
    </I18nextProvider>
  );
  const remove = screen.getByRole('button', { name: 'Remove query b' });
  fireEvent.focus(remove);
  expect(active).toHaveBeenCalledWith('b');
  view.rerender(
    <I18nextProvider i18n={i18n}>
      <ExploreMetricPlanEditor {...props} activeRef="b" />
    </I18nextProvider>
  );
  expect(screen.getByRole('button', { name: 'Remove query b' })).toBe(remove);
  fireEvent.click(screen.getByRole('button', { name: 'Labels for query b' }));
  await screen.findByRole('combobox', { name: 'Label key' });
  expect(screen.getAllByRole('combobox', { name: 'Label key' })).toHaveLength(1);
  fireEvent.click(remove);
  expect(change).toHaveBeenCalledWith({ ...plan, queries: [plan.queries[0]] });
});
it('keeps the untouched virtual empty source neutral but shows errors after submission or structural edits', () => {
  const plan: MetricPlan = { version: 1, queries: [{ refId: 'a', metric: '' }], formulas: [] };
  const props = { plan, onChange: vi.fn(), activeRef: 'a', onActiveRefChange: vi.fn() };
  const view = render(
    <I18nextProvider i18n={i18n}>
      <ExploreMetricPlanEditor {...props} pristine />
    </I18nextProvider>
  );
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  view.rerender(
    <I18nextProvider i18n={i18n}>
      <ExploreMetricPlanEditor {...props} pristine={false} />
    </I18nextProvider>
  );
  expect(screen.getByRole('alert')).toHaveTextContent('Select a metric.');
  view.rerender(
    <I18nextProvider i18n={i18n}>
      <ExploreMetricPlanEditor
        {...props}
        pristine
        plan={{ ...plan, queries: [...plan.queries, { refId: 'b', metric: '' }] }}
      />
    </I18nextProvider>
  );
  expect(screen.getAllByRole('alert')).toHaveLength(2);
});

it('wraps the formula with a discoverable function without submitting and returns input focus', async () => {
  render(
    <Harness
      initial={{ version: 1, queries: [{ refId: 'a', metric: 'cpu' }], formulas: [{ id: 'f1', expression: 'a / 2' }] }}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: 'Add function to formula f1' }));
  const item = await screen.findByRole('menuitem', { name: /abs/ });
  await waitFor(() => expect(item).toHaveFocus());
  fireEvent.click(item);
  expect(screen.getByLabelText('Formula f1')).toHaveValue('abs(a / 2)');
  expect(screen.getByLabelText('Formula f1')).toHaveFocus();
});

it('keeps metric, from filters and aggregation/grouping together without opening advanced options', () => {
  render(
    <Harness
      initial={{ version: 1, queries: [{ refId: 'a', metric: 'cpu', metricFilter: 'host="one"' }], formulas: [] }}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: 'Edit host=one' }));
  const filter = screen.getByRole('textbox', { name: `a ${i18n.t('exploreMetric.filter')}` });
  expect(filter.closest('details')).toBeNull();
  const row = screen.getByRole('group', { name: 'Query a' });
  expect(within(row).getByLabelText('Metric a')).toHaveValue('cpu');
  expect(within(row).getByRole('combobox', { name: `a ${i18n.t('exploreMetric.aggregation')}` })).toBeInTheDocument();
  expect(within(row).getByRole('combobox', { name: `a ${i18n.t('exploreMetric.groupBy')}` })).toBeInTheDocument();
  expect(within(row).getByRole('button', { name: 'Query a options' })).toHaveAttribute('aria-expanded', 'false');
  fireEvent.change(filter, { target: { value: 'host="two"' } });
  expect(filter).toHaveValue('host="two"');
});
it('clears only the selected grouping and returns focus to its tag input', () => {
  const initial: MetricPlan = {
    version: 1,
    queries: [{ refId: 'a', metric: 'cpu', groupBy: 'region', metricFilter: 'host="one"' }],
    formulas: []
  };
  render(<Harness initial={initial} />);
  const grouping = screen.getByRole('combobox', { name: `a ${i18n.t('exploreMetric.groupBy')}` });
  expect(grouping).toHaveValue('region');
  fireEvent.click(screen.getByRole('button', { name: 'Remove grouping by region' }));
  expect(grouping).toHaveFocus();
  expect(grouping).toHaveValue('');
  expect(screen.getByRole('button', { name: 'Edit host=one' })).toBeVisible();
  expect(screen.getByLabelText('Metric a')).toHaveValue('cpu');
});
it('removes one inline matcher, preserves the remaining value and returns focus within its row', () => {
  const raw = 'host="one",region!="us-west"';
  render(
    <Harness initial={{ version: 1, queries: [{ refId: 'a', metric: 'cpu', metricFilter: raw }], formulas: [] }} />
  );
  const row = within(screen.getByRole('group', { name: 'Query a' }));
  fireEvent.click(row.getByRole('button', { name: 'Remove host' }));
  const edit = row.getByRole('button', { name: 'Edit region!=us-west' });
  expect(edit).toHaveFocus();
  fireEvent.click(edit);
  const field = row.getByRole('textbox', { name: `a ${i18n.t('exploreMetric.filter')}` });
  expect(field).toHaveValue('region != "us-west"');
  expect(field).toHaveFocus();
  fireEvent.keyDown(field, { key: 'Escape' });
  expect(row.getByRole('button', { name: 'Edit region!=us-west' })).toHaveFocus();
  fireEvent.click(row.getByRole('button', { name: 'Remove region' }));
  expect(row.getByRole('textbox', { name: `a ${i18n.t('exploreMetric.filter')}` })).toHaveFocus();
});

it('keeps unrecognized metric expressions available verbatim', () => {
  const raw = 'region=~"us-.*"';
  render(
    <Harness initial={{ version: 1, queries: [{ refId: 'a', metric: 'cpu', metricFilter: raw }], formulas: [] }} />
  );
  expect(screen.getByRole('textbox', { name: `a ${i18n.t('exploreMetric.filter')}` })).toHaveValue(raw);
  expect(screen.queryByRole('button', { name: 'Remove region' })).not.toBeInTheDocument();
});

it('protects scope-owned matchers when removing individual conditions', () => {
  const onChange = vi.fn();
  render(
    <I18nextProvider i18n={i18n}>
      <ExploreMetricPlanEditor
        plan={{
          version: 1,
          queries: [{ refId: 'a', metric: 'cpu', metricFilter: 'service_name="api",region="west"' }],
          formulas: []
        }}
        onChange={onChange}
        activeRef="a"
        onActiveRefChange={() => {}}
        lockedLabels={['service_name']}
      />
    </I18nextProvider>
  );
  const locked = screen.getByRole('button', { name: 'Remove service_name' });
  expect(locked).toBeDisabled();
  fireEvent.click(locked);
  expect(onChange).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Remove region' }));
  expect(onChange).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ queries: [expect.objectContaining({ metricFilter: 'service_name = "api"' })] })
  );
});

it('summarizes enabled advanced values while retaining exact editable values and formulas', () => {
  render(
    <Harness
      initial={{
        version: 1,
        queries: [
          {
            refId: 'a',
            metric: 'cpu',
            step: '300',
            timeShiftSeconds: 3600,
            rollup: { aggregation: 'avg', intervalSeconds: 300 }
          }
        ],
        formulas: [{ id: 'f1', expression: 'a / 2' }]
      }}
    />
  );
  const advanced = screen.getByRole('button', { name: 'Query a options' });
  expect(advanced).toHaveAttribute('aria-expanded', 'false');
  const summary = screen.getByText(/avg\(300 s\)/);
  expect(summary).toHaveTextContent('3600');
  expect(summary.closest('button')).toBeNull();
  fireEvent.click(screen.getByText('Modify'));
  expect(screen.getByRole('textbox', { name: 'a Step (seconds)' })).toHaveValue('300');
  expect(screen.getByLabelText('Formula f1')).toHaveValue('a / 2');
});

it('labels grouping clearly and gives the empty grouping input a discoverable placeholder', () => {
  render(<Harness initial={{ version: 1, queries: [{ refId: 'a', metric: 'cpu' }], formulas: [] }} />);
  const group = screen.getByRole('combobox', { name: `a ${i18n.t('exploreMetric.groupBy')}` });
  expect(within(group.closest('label')!).getByText(i18n.t('explore.metricComposition.groupPlaceholder'))).toBeVisible();
  expect(group.closest('label')).toHaveTextContent(i18n.t('explore.metricComposition.byLabel'));
});
it('focuses the first label control when discovery opens', async () => {
  render(
    <I18nextProvider i18n={i18n}>
      <ExploreMetricPlanEditor
        plan={{ version: 1, queries: [{ refId: 'a', metric: 'cpu' }], formulas: [] }}
        activeRef="a"
        onChange={vi.fn()}
        onActiveRefChange={vi.fn()}
        labelKeys={{ state: 'ready', items: ['host'], truncated: false }}
      />
    </I18nextProvider>
  );
  const trigger = screen.getByRole('button', { name: 'Labels for query a' });
  trigger.focus();
  fireEvent.click(trigger);
  await waitFor(() => expect(screen.getByRole('combobox', { name: 'Label key' })).toHaveFocus());
});

it('edits an alias and telemetry mode for just the selected query and retains its native weighting choice', async () => {
  render(
    <Harness
      initial={{
        version: 1,
        queries: [
          { refId: 'a', metric: 'cpu', autoWeight: true },
          { refId: 'b', metric: 'memory', alias: 'Memory' }
        ],
        formulas: []
      }}
    />
  );
  const a = within(screen.getByRole('group', { name: 'Query a' }));
  const b = within(screen.getByRole('group', { name: 'Query b' }));
  fireEvent.click(a.getByRole('button', { name: 'Query a options' }));
  const alias = a.getByRole('textbox', { name: 'Legend alias for a' });
  expect(alias).toHaveAttribute('maxlength', '64');
  const label = zh.explore.metricNumber.avg + ' (CPU)';
  fireEvent.change(alias, { target: { value: label } });
  const mode = a.getByRole('combobox', { name: 'a Telemetry source' });
  const weighting = a.getByRole('checkbox', { name: /Automatically weight/ });
  expect(weighting).toBeChecked();
  fireEvent.mouseDown(mode);
  fireEvent.click(await screen.findByText('Combined telemetry'));
  expect(weighting).toBeDisabled();
  expect(weighting).not.toBeChecked();
  fireEvent.click(a.getByRole('button', { name: 'Query a options' }));
  expect(a.getByText(text => text.includes(label) && text.includes('Combined telemetry'))).toBeVisible();
  fireEvent.click(b.getByRole('button', { name: 'Query b options' }));
  expect(b.getByRole('textbox', { name: 'Legend alias for b' })).toHaveValue('Memory');
  expect(b.getByText('Native telemetry')).toBeVisible();
  fireEvent.click(a.getByRole('button', { name: 'Query a options' }));
  fireEvent.mouseDown(mode);
  fireEvent.click((await screen.findAllByText('Native telemetry')).find(node => node.closest('.ant-select-item'))!);
  expect(weighting).toBeEnabled();
  expect(weighting).toBeChecked();
});

it('offers every metric function and applies a rolling window without losing the formula alias', async () => {
  render(
    <Harness
      initial={{
        version: 1,
        queries: [{ refId: 'a', metric: 'cpu' }],
        formulas: [{ id: 'f1', expression: 'a + 3', alias: 'Latency' }]
      }}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: 'Add function to formula f1' }));
  const menu = await screen.findByRole('menu');
  const options = Array.from(menu.querySelectorAll('code'), item => item.textContent);
  expect(options).toHaveLength(63);
  expect(options.sort()).toEqual(Object.keys(zh.explore.metricComposition.functions).sort());
  expect(screen.getByRole('menuitem', { name: /^anomalies/ })).toHaveAttribute('aria-disabled', 'true');
  fireEvent.click(screen.getByRole('menuitem', { name: /rollingavg_29/ }));
  const expression = screen.getByLabelText('Formula f1');
  expect(expression).toHaveValue('rollingavg_29(a + 3)');
  expect(expression).toHaveFocus();
  const alias = screen.getByRole('textbox', { name: 'Legend alias for f1' });
  expect(alias).toHaveValue('Latency');
  expect(alias).toHaveAttribute('maxlength', '64');
  fireEvent.change(alias, { target: { value: 'Latency mean' } });
  expect(alias).toHaveValue('Latency mean');
  expect(expression).toHaveValue('rollingavg_29(a + 3)');
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it("keeps the row modifier after the editable query and targets that row's options", () => {
  render(
    <Harness
      initial={{
        version: 1,
        queries: [{ refId: 'a', metric: 'cpu', metricFilter: 'host="one"', groupBy: 'host' }],
        formulas: []
      }}
    />
  );
  const row = screen.getByRole('group', { name: i18n.t('explore.metricComposition.queryOwner', { ref: 'a' }) });
  const advanced = within(row).getByRole('button', { name: i18n.t('explore.metricComposition.options', { ref: 'a' }) });
  const filter = within(row).getByRole('button', { name: 'Edit host=one' });
  expect(filter.compareDocumentPosition(advanced) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(document.getElementById(advanced.getAttribute('aria-controls')!)).toContainElement(
    within(row).getByLabelText(`a ${i18n.t('exploreMetric.step')}`)
  );
  expect(within(row).getByLabelText('Metric a')).toHaveValue('cpu');
  expect(filter).toHaveTextContent('host=one');
  expect(within(row).getByRole('combobox', { name: `a ${i18n.t('exploreMetric.groupBy')}` })).toHaveValue('host');
  fireEvent.click(advanced);
  expect(within(row).getByLabelText(`a ${i18n.t('exploreMetric.step')}`)).toBeVisible();
});

it('reveals invalid advanced values and keeps the corrected control open under focus', () => {
  render(<Harness initial={{ version: 1, queries: [{ refId: 'a', metric: 'cpu', step: 'invalid' }], formulas: [] }} />);
  const advanced = screen.getByRole('button', { name: i18n.t('explore.metricComposition.options', { ref: 'a' }) });
  const step = screen.getByLabelText(`a ${i18n.t('exploreMetric.step')}`);
  expect(advanced).toHaveAttribute('aria-expanded', 'true');
  expect(step).toBeVisible();
  expect(step).toHaveAttribute('aria-invalid', 'true');
  step.focus();
  fireEvent.change(step, { target: { value: '60' } });
  expect(step).not.toHaveAttribute('aria-invalid', 'true');
  expect(step).toHaveValue('60');
  expect(step).toHaveFocus();
  expect(advanced).toHaveAttribute('aria-expanded', 'true');
  expect(step).toBeVisible();
});

it('only reveals the invalid advanced row and describes the join constraint in the active language', () => {
  render(
    <Harness
      initial={{
        version: 1,
        queries: [
          { refId: 'a', metric: 'cpu', step: '60' },
          {
            refId: 'b',
            metric: 'disk',
            groupBy: 'rack',
            referenceJoin: { table: 'nodes', field: 'host', column: 'host', columns: ['region'], type: 'left' }
          }
        ],
        formulas: []
      }}
    />
  );
  const options = (ref: string) =>
    screen.getByRole('button', { name: i18n.t('explore.metricComposition.options', { ref }) });
  expect(options('a')).toHaveAttribute('aria-expanded', 'false');
  expect(options('b')).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('alert')).toHaveTextContent('b: ');
  expect(screen.getByRole('alert')).not.toHaveTextContent('explore.metricComposition.');
  fireEvent.click(options('b'));
  expect(options('b')).toHaveAttribute('aria-expanded', 'false');
});

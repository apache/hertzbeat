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

import { I18nextProvider } from 'react-i18next';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { initializeI18n, loadLocale, i18n } from '@/core/i18n/i18n';
import { DashboardMetricViewEditor } from './dashboard-metric-view-editor';
beforeAll(async () => {
  await initializeI18n();
  await loadLocale('en-US');
});
afterEach(cleanup);
it('updates only display draft and retains hidden rank output for split ranking', () => {
  const plan = {
    version: 1 as const,
    queries: [{ refId: 'a', metric: 'cpu' }],
    formulas: [{ id: 'f1', expression: 'a*2' }]
  };
  const view = {
    mode: 'split' as const,
    hidden: [],
    splitBy: 'host',
    splitRankBy: 'a',
    splitOrder: 'bottom' as const,
    splitScale: 'independent' as const,
    splitLimit: 3
  };
  const change = vi.fn();
  render(
    <I18nextProvider i18n={i18n}>
      <DashboardMetricViewEditor plan={plan} view={view} onChange={change} disabled={false} />
    </I18nextProvider>
  );
  fireEvent.click(screen.getByRole('checkbox', { name: 'a' }));
  expect(change).toHaveBeenCalledWith({ ...view, hidden: ['a'] });
  const split = screen.getByRole('combobox', { name: i18n.t('explore.metricComposition.splitBy') });
  fireEvent.change(split, { target: { value: 'zone' } });
  fireEvent.keyDown(split, { key: 'Enter', code: 'Enter', keyCode: 13 });
  expect(change).toHaveBeenLastCalledWith({ ...view, splitBy: ['host', 'zone'] });
  expect(view.splitBy).toBe('host');
});

it('changes a number calculation without revealing hidden series or altering a locked panel', async () => {
  const plan = {
    version: 1 as const,
    queries: [{ refId: 'a', metric: 'level', alias: 'Sensor' }],
    formulas: [{ id: 'f1', expression: 'abs(a)', alias: 'Level' }]
  };
  const view = { mode: 'number' as const, hidden: ['a'], numberCalculation: 'latest' as const };
  const change = vi.fn();
  const editor = (disabled: boolean) => (
    <I18nextProvider i18n={i18n}>
      <DashboardMetricViewEditor plan={plan} view={view} onChange={change} disabled={disabled} />
    </I18nextProvider>
  );
  render(
    <I18nextProvider i18n={i18n}>
      <DashboardMetricViewEditor
        plan={plan}
        view={{ mode: 'chart', hidden: ['a'] }}
        disabled={false}
        onChange={change}
      />
    </I18nextProvider>
  );
  fireEvent.mouseDown(screen.getByRole('combobox', { name: i18n.t('explore.metricComposition.display') }));
  fireEvent.click(
    await screen.findByText(i18n.t('explore.metricComposition.views.number'), {
      selector: '.ant-select-item-option-content'
    })
  );
  expect(change).toHaveBeenCalledWith({ mode: 'number', hidden: ['a'] });
  cleanup();
  const { rerender } = render(editor(false));
  const picker = () => screen.getByRole('combobox', { name: i18n.t('explore.metricNumber.calculation') });
  fireEvent.mouseDown(picker());
  fireEvent.click(
    await screen.findByText(i18n.t('explore.metricNumber.avg'), { selector: '.ant-select-item-option-content' })
  );
  expect(change).toHaveBeenCalledWith({ ...view, numberCalculation: 'avg' });
  expect(screen.getByRole('checkbox', { name: 'a · Sensor' })).not.toBeChecked();
  expect(screen.getByRole('checkbox', { name: 'f1 · Level' })).toBeChecked();
  rerender(editor(true));
  expect(picker()).toBeDisabled();
});

it('rejects over-budget view edits without changing the last saved split, then accepts a smaller selection', () => {
  const plan = { version: 1 as const, queries: [{ refId: 'a', metric: 'cpu' }], formulas: [] };
  const view = {
    mode: 'split' as const,
    hidden: [],
    splitBy: Array.from({ length: 16 }, (_, i) => String(i).padEnd(121, 'x'))
  };
  const extra = 2048 - JSON.stringify(view).length;
  view.splitBy = view.splitBy.map((label, index) =>
    label.padEnd(121 + Math.min(7, Math.max(0, extra - index * 7)), 'z')
  );
  expect(JSON.stringify(view)).toHaveLength(2048);
  const change = vi.fn();
  render(
    <I18nextProvider i18n={i18n}>
      <DashboardMetricViewEditor plan={plan} view={view} onChange={change} disabled={false} />
    </I18nextProvider>
  );
  fireEvent.click(screen.getByRole('checkbox', { name: 'a' }));
  expect(change).not.toHaveBeenCalled();
  expect(screen.getByRole('alert')).toHaveTextContent(i18n.t('explore.metricComposition.splitLabelLimit'));
  const split = screen.getByRole('combobox', { name: i18n.t('explore.metricComposition.splitBy') });
  fireEvent.keyDown(split, { key: 'Backspace', code: 'Backspace', keyCode: 8 });
  expect(change).toHaveBeenCalledWith({ ...view, splitBy: view.splitBy.slice(0, -1) });
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('shares the chart appearance inputs, hiding line-only fields on bars and locking the saved panel', () => {
  const onChange = vi.fn();
  const plan = { version: 1 as const, queries: [{ refId: 'a', metric: 'cpu' }], formulas: [] };
  const view = { mode: 'chart' as const, hidden: [], chart: { lineWidth: 3 as const, lineStyle: 'dotted' as const } };
  const editor = (display: 'line' | 'bar', disabled = false) => (
    <I18nextProvider i18n={i18n}>
      <DashboardMetricViewEditor
        plan={plan}
        view={{ ...view, chart: { ...view.chart, display } }}
        onChange={onChange}
        disabled={disabled}
      />
    </I18nextProvider>
  );
  const { rerender } = render(editor('line'));
  const combo = (name: string) => screen.getByRole('combobox', { name });
  fireEvent.mouseDown(combo('Color palette'));
  fireEvent.click(screen.getByRole('option', { name: 'Consistent by tag' }));
  expect(onChange).toHaveBeenLastCalledWith({
    ...view,
    chart: { ...view.chart, display: 'line', palette: 'consistent' }
  });
  rerender(editor('bar', true));
  expect(screen.queryByRole('combobox', { name: 'Line style' })).toBeNull();
  expect(combo('Color palette')).toBeDisabled();
  expect(screen.getByRole('checkbox', { name: 'Show legend' })).toBeDisabled();
  rerender(editor('line', true));
  expect(combo('Line style')).toBeDisabled();
  expect(combo('Stroke')).toBeDisabled();
});

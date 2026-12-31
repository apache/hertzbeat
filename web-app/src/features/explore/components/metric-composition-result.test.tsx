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

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { I18nextProvider } from 'react-i18next';
import { initializeI18n, loadLocale, i18n } from '@/core/i18n/i18n';
import type { MetricView } from '@/platform/perses';
import { MetricCompositionControls, MetricViewSelector } from './metric-composition-result';
beforeAll(async () => {
  await initializeI18n();
  await loadLocale('en-US');
});
afterEach(cleanup);
it.each([
  ['permission', false],
  ['overloaded', true]
] as const)('renders the specific %s reason without exposing server details', (kind, retryable) => {
  render(
    <I18nextProvider i18n={i18n}>
      <MetricCompositionControls
        view={{ mode: 'chart', hidden: [] }}
        onChange={vi.fn()}
        composition={{
          plan: { version: 1, queries: [{ refId: 'a', metric: 'cpu' }], formulas: [] },
          sources: [
            { refId: 'a', state: 'error', failure: { kind, retryable, messageKey: `perses.query.${kind}` }, series: [] }
          ],
          formulas: []
        }}
      />
    </I18nextProvider>
  );
  expect(screen.getByRole('checkbox')).toHaveAccessibleName(`a · ${i18n.t(`explore.perses.${kind}`)}`);
});

it('keeps output aliases next to their original reference and formula', () => {
  const formula = { id: 'f1', expression: 'abs(a)' };
  render(
    <I18nextProvider i18n={i18n}>
      <MetricCompositionControls
        view={{ mode: 'chart', hidden: ['a'] }}
        onChange={vi.fn()}
        composition={{
          plan: {
            version: 1,
            queries: [{ refId: 'a', metric: 'depth', alias: ' Sensor ' }],
            formulas: [{ ...formula, alias: ' Level ' }]
          },
          sources: [{ refId: 'a', state: 'ready', series: [] }],
          formulas: [{ ...formula, state: 'ready', series: [] }]
        }}
      />
    </I18nextProvider>
  );
  const source = screen.getByRole('checkbox', { name: /^a · Sensor · / });
  expect(source).not.toBeChecked();
  expect(source.closest('label')).toHaveTextContent(/^a · Sensor$/);
  expect(screen.getByRole('checkbox', { name: /^f1 · Level · abs\(a\) · / })).toBeChecked();
});

it('shows compact ready references while preserving status labels and visibility actions', () => {
  const onChange = vi.fn();
  render(
    <I18nextProvider i18n={i18n}>
      <MetricCompositionControls
        view={{ mode: 'chart', hidden: [] }}
        onChange={onChange}
        composition={{
          plan: { version: 1, queries: [{ refId: 'a', metric: 'cpu' }], formulas: [] },
          sources: [{ refId: 'a', state: 'ready', series: [] }],
          formulas: []
        }}
      />
    </I18nextProvider>
  );
  const output = screen.getByRole('checkbox', { name: `a · ${i18n.t('explore.metricComposition.states.ready')}` });
  expect(output.closest('label')).toHaveTextContent(/^A$/);
  fireEvent.click(output);
  expect(onChange).toHaveBeenLastCalledWith({ mode: 'chart', hidden: ['a'] });
});

it('moves between the available views with the arrow keys without discarding chart settings', () => {
  const onChange = vi.fn();
  const view: MetricView = { mode: 'chart', hidden: ['b'], chart: { display: 'bar', legend: false } };
  render(
    <I18nextProvider i18n={i18n}>
      <MetricViewSelector view={view} onChange={onChange}>
        {null}
      </MetricViewSelector>
    </I18nextProvider>
  );
  const chart = screen.getByRole('tab', { name: i18n.t('exploreMetric.chart') });
  const data = screen.getByRole('tab', { name: i18n.t('exploreMetric.data') });
  fireEvent.keyDown(chart, { key: 'ArrowRight' });
  expect(data).toHaveFocus();
  expect(onChange).toHaveBeenLastCalledWith({ ...view, mode: 'table' });
  fireEvent.keyDown(data, { key: 'ArrowRight' });
  const number = screen.getByRole('tab', { name: i18n.t('explore.metricComposition.views.number') });
  expect(number).toHaveFocus();
  expect(onChange).toHaveBeenLastCalledWith({ ...view, mode: 'number' });
  fireEvent.keyDown(number, { key: 'End' });
  expect(screen.getByRole('tab', { name: i18n.t('explore.metricComposition.views.split') })).toHaveFocus();
  expect(onChange).toHaveBeenLastCalledWith({ ...view, mode: 'split' });
});

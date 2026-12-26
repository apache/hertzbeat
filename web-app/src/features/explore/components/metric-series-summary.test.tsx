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

import { cleanup, render as renderView, screen } from '@testing-library/react';
import type { TFunction } from 'i18next';
import { afterEach, beforeAll, expect, it } from 'vitest';
import { I18nextProvider } from 'react-i18next';
import type { ReactElement } from 'react';
import { i18n, initializeI18n, loadLocale } from '@/core/i18n/i18n';
import { formatMetricSampleValue } from '../model/metric-sample-model';
import { MetricSeriesSummary } from './metric-series-summary';
beforeAll(async () => {
  await initializeI18n();
  await loadLocale('en-US');
});
afterEach(cleanup);
function render(node: ReactElement) {
  return renderView(<I18nextProvider i18n={i18n}>{node}</I18nextProvider>);
}
it('visibly identifies same-name series by number and labels', () => {
  render(
    <MetricSeriesSummary
      t={((key: string) => key) as TFunction}
      series={['a', 'b'].map(host => ({
        key: host,
        name: 'cpu',
        labels: { __name__: 'cpu', host },
        points: [[100, 1]]
      }))}
    />
  );
  expect(screen.getByRole('rowheader', { name: '#1 cpu host=a' })).toBeVisible();
  expect(screen.getByRole('rowheader', { name: '#2 cpu host=b' })).toBeVisible();
  expect(screen.queryByText('__name__=cpu')).not.toBeInTheDocument();
});

it('shares each exact metric and unit once while keeping changing labels and full names accessible', () => {
  const name = 'remote_models_fetch_update_duration_ms_milliseconds_bucket';
  render(
    <MetricSeriesSummary
      t={((key: string) => key) as TFunction}
      series={[
        ...['0', '10', '+Inf'].map((le, index) => ({
          key: String(index),
          name,
          unit: 'ms',
          labels: { __name__: name, host: 'worker', le },
          points: [[100, index]]
        })),
        { key: 'other', name: 'memory_bytes', unit: 'bytes', labels: { host: 'worker' }, points: [[100, 42]] }
      ]}
    />
  );
  expect(screen.getAllByText(name, { exact: true })).toHaveLength(1);
  expect(screen.getAllByText('memory_bytes', { exact: true })).toHaveLength(1);
  expect(screen.getByRole('rowheader', { name: '#1 ' + name + ' host=worker · le=0' })).toBeVisible();
  expect(screen.getByText('le=+Inf', { exact: true })).toBeVisible();
});

it('does not combine the same metric across different units', () => {
  render(
    <MetricSeriesSummary
      t={((key: string) => key) as TFunction}
      series={[
        { key: 'ms', name: 'duration', unit: 'ms', labels: { host: 'a' }, points: [[100, 1]] },
        { key: 's', name: 'duration', unit: 's', labels: { host: 'a' }, points: [[100, 2]] }
      ]}
    />
  );
  expect(screen.getAllByText('duration', { exact: true })).toHaveLength(2);
  expect(screen.getAllByRole('rowgroup')).toHaveLength(3);
  expect(screen.getByRole('rowheader', { name: '#1 duration host=a' })).toBeVisible();
  expect(screen.getByRole('rowheader', { name: '#2 duration host=a' })).toBeVisible();
});

it.each(['constructor', 'toString', 'hasOwnProperty'])('keeps differing own %s labels visible', key => {
  render(
    <MetricSeriesSummary
      t={((value: string) => value) as TFunction}
      series={['worker-a', 'worker-b'].map(value => ({
        key: value,
        name: 'cpu',
        labels: { host: 'fixture', [key]: value },
        points: [[100, 1]]
      }))}
    />
  );
  expect(screen.getByText(`${key}=worker-a`, { exact: true })).toBeVisible();
  expect(screen.getByText(`${key}=worker-b`, { exact: true })).toBeVisible();
  expect(screen.getAllByText('host=fixture', { exact: true })).toHaveLength(1);
});

it.each(['constructor', 'toString', 'hasOwnProperty'])('keeps a %s label owned by only one series visible', key => {
  render(
    <MetricSeriesSummary
      t={((value: string) => value) as TFunction}
      series={[
        { key: 'a', name: 'cpu', labels: { host: 'fixture', [key]: 'worker-a' }, points: [[100, 1]] },
        { key: 'b', name: 'cpu', labels: { host: 'fixture' }, points: [[100, 2]] }
      ]}
    />
  );
  expect(screen.getByText(`${key}=worker-a`, { exact: true })).toBeVisible();
});

const label = ((key: string, opts?: { count?: number }) =>
  opts?.count === undefined ? key : opts.count + ' valid returned points') as TFunction;

it('keeps alias, query reference and raw identity visible without extra rows that break column order', () => {
  const item = { name: 'cpu', unit: 'ms', labels: { __name__: 'cpu', host: 'one' }, points: [[1, 1]] };
  render(
    <MetricSeriesSummary
      t={label}
      series={[
        { ...item, key: 'exec1', alias: 'Latency', refId: 'a' },
        { ...item, key: 'exec2', alias: 'Latency', refId: 'b' },
        { ...item, key: 'exec3', alias: 'Compute', refId: 'c' }
      ]}
    />
  );
  const table = screen.getByRole('table');
  const rows = table.querySelectorAll('tbody tr');
  expect(rows).toHaveLength(3);
  expect(table.querySelectorAll('tbody')).toHaveLength(2);
  expect(rows[0]).toHaveTextContent('Latency');
  expect(rows[2]).toHaveTextContent('Compute');
  for (const [i, ref] of ['A', 'B', 'C'].entries()) {
    const header = rows[i]!.querySelector('th')!;
    expect(header).toHaveTextContent(ref);
    expect(header).toHaveAccessibleName(expect.stringContaining('cpu'));
    expect(header).toHaveAccessibleName(expect.stringContaining('host=one'));
    expect(header).toHaveAccessibleDescription('1 valid returned points');
    expect(header).not.toHaveTextContent('__name__');
  }
});

it('reports all finite samples including zero and computes an unweighted mean before rounding', () => {
  const sample = { name: 'latency', labels: { host: 'node' } };
  render(
    <MetricSeriesSummary
      t={label}
      series={[
        { ...sample, key: 'long', points: Array.from({ length: 151 }, (_, i) => [i, i + 1]) },
        {
          ...sample,
          key: 'gap',
          points: [
            [1, null],
            [2, 'invalid'],
            [3, Infinity]
          ]
        },
        {
          ...sample,
          key: 'mixed',
          points: [
            [0, 0],
            [1, 2],
            [2, null]
          ]
        },
        {
          ...sample,
          key: 'cancel',
          points: [
            [1, Number.MAX_VALUE],
            [2, 3],
            [3, -Number.MAX_VALUE]
          ]
        },
        {
          ...sample,
          key: 'range',
          points: [
            [1, Number.MAX_VALUE],
            [2, Number.MAX_VALUE]
          ]
        }
      ]}
    />
  );
  const table = screen.getByRole('table');
  const headers = Array.from(table.querySelectorAll('thead th')).map(cell => cell.getAttribute('data-column-id'));
  const column = (name: string) =>
    Array.from(table.querySelectorAll('tbody tr')).map(row => row.children[headers.indexOf(name)]?.textContent);
  expect(column('mean')).toEqual(['76', '—', '1', '1', formatMetricSampleValue(Number.MAX_VALUE)]);
  expect(column('count')).toEqual(['151', '0', '2', '3', '2']);
  expect(column('latest')).toEqual([
    '151',
    '—',
    '2',
    formatMetricSampleValue(-Number.MAX_VALUE),
    formatMetricSampleValue(Number.MAX_VALUE)
  ]);
  expect(column('min')[2]).toBe('0');
  expect(table.querySelector('th[data-column-id=mean]')).toHaveAttribute(
    'title',
    'explore.metricNumber.sampleSemantics'
  );
});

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

import { metricTemporalControl, parseMetricPlan } from '@/platform/perses';
import { buildSignalApiPath } from '../api/explore-signal-paths';
import type { MetricExploreQuery } from '../model/explore-query';
import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { draftFromQuery, type ExploreSubmissionViewModel } from '../model/explore-submission-model';
import { useMetricPlanEditor } from './use-metric-plan-editor';
const suggestions = vi.hoisted(() => vi.fn(() => ({ state: 'idle', items: [], truncated: false })));
vi.mock('./use-metric-governance', () => ({ useMetricPercentiles: () => undefined }));
vi.mock('./use-metric-label-suggestions', () => ({ useMetricLabelSuggestions: suggestions }));
const query = { signal: 'metrics' as const, timeRange: 'last-30m' as const, serviceName: 'old', query: 'cpu' };
function submission(): ExploreSubmissionViewModel {
  return {
    draft: { ...draftFromQuery(query), serviceName: 'pending' },
    errors: {},
    updateField: vi.fn(),
    submit: vi.fn(),
    applyLogPatch: vi.fn(),
    resetDraft: vi.fn(),
    removeFilter: vi.fn(),
    removeFilters: vi.fn()
  };
}
it('keeps a selected label when focus moves inside the same query row', () => {
  const { result } = renderHook(() => useMetricPlanEditor(submission(), query, { from: 1000, to: 2000 }));
  act(() => {
    if (result.current && !result.current.invalid) result.current.onSelectedLabelChange('host');
  });
  act(() => {
    if (result.current && !result.current.invalid) result.current.onActiveRefChange('a');
  });
  expect(result.current && !result.current.invalid && result.current.selectedLabel).toBe('host');
  expect(suggestions).toHaveBeenLastCalledWith(
    expect.objectContaining({ serviceName: 'pending', query: 'cpu' }),
    { from: 1000, to: 2000 },
    'host'
  );
});
it('serializes a legacy raw-default source without an invalid empty enum', () => {
  const model = submission();
  const { result } = renderHook(() => useMetricPlanEditor(model));
  act(() => {
    if (result.current && !result.current.invalid) result.current.select('memory');
  });
  const update = vi.mocked(model.updateField).mock.calls[0]?.[0];
  if (update?.field !== 'metricPlan') throw new Error('Expected an encoded metric plan');
  const source: unknown = JSON.parse(update.value).queries[0];
  expect(source).toMatchObject({ metric: 'memory', refId: 'a' });
  expect(source).not.toHaveProperty('temporalAggregation');
});

it('distinguishes pristine virtual selection from structured or rejected authoring', () => {
  const model = submission();
  model.draft = draftFromQuery({ signal: 'metrics', timeRange: 'last-30m' });
  const { result, rerender } = renderHook(() => useMetricPlanEditor(model));
  expect(result.current && !result.current.invalid && result.current.pristine).toBe(true);
  model.errors = { metricPlan: 'invalid_metric_plan' };
  rerender();
  expect(result.current && !result.current.invalid && result.current.pristine).toBe(false);
  model.errors = {};
  if (model.draft.signal !== 'metrics') throw new Error('Expected metrics draft');
  model.draft = {
    ...model.draft,
    metricPlan: JSON.stringify({ version: 1, queries: [{ refId: 'a', metric: '' }], formulas: [] })
  };
  rerender();
  expect(result.current && !result.current.invalid && result.current.pristine).toBe(false);
});

it('keeps discovery ownership stable when only presentation URL state changes', () => {
  const draft = submission();
  const window = { from: 1000, to: 2000 };
  const { result, rerender } = renderHook(
    ({ metricView }) => useMetricPlanEditor(draft, { ...query, metricView }, window),
    { initialProps: { metricView: undefined as string | undefined } }
  );
  const initial = result.current && !result.current.invalid ? result.current.discoveryIdentity : undefined;
  rerender({ metricView: JSON.stringify({ mode: 'chart', hidden: [], chart: { display: 'bar' } }) });
  expect(result.current && !result.current.invalid && result.current.discoveryIdentity).toBe(initial);
});

const receipt: MetricExploreQuery = {
  signal: 'metrics',
  timeRange: 'last-30m',
  intakeProfileId: 'server-direct',
  serviceName: 'checkout',
  serviceNamespace: 'shop',
  environment: 'preview',
  metricFilter: 'hertzbeat_collector_id=~"^$"',
  start: 1000,
  end: 2000
};

function catalogRead(scope: MetricExploreQuery, declaredGauge = false) {
  const model = { ...submission(), draft: draftFromQuery(scope) };
  const { result } = renderHook(() => useMetricPlanEditor(model, scope, { from: 1000, to: 2000 }));
  const metric = 'system_cpu_logical_count';
  act(() => {
    if (!result.current || result.current.invalid) throw new Error('Expected a usable metric editor');
    result.current.select(
      metric,
      declaredGauge
        ? {
            state: 'available',
            source: 'opentelemetry',
            quality: 'declared',
            originalName: metric,
            declaredType: 'gauge',
            declaredUnit: '1',
            temporality: null,
            description: null,
            sampleRole: 'unknown',
            sampleUnit: null
          }
        : undefined
    );
  });
  const field = vi.mocked(model.updateField).mock.calls[0]?.[0];
  if (field?.field !== 'metricPlan') throw new Error('Expected an encoded metric plan');
  const row = parseMetricPlan(field.value).queries[0]!;
  const path = buildSignalApiPath({
    ...scope,
    query: row.metric,
    metricFilter: row.metricFilter,
    temporalAggregation: metricTemporalControl(row)
  });
  return new URL(path, 'https://example.invalid').searchParams;
}

it.each([true, false])('keeps catalog samples inside the receipt with declared gauge %s', gauge => {
  const params = catalogRead(receipt, gauge);
  expect(params.get('temporalAggregation')).toBe('rollup_samples:raw');
  expect(params.get('start')).toBe('1000');
  expect(params.get('end')).toBe('2000');
  expect(params.get('filter')).toBe(receipt.metricFilter);
});

it('preserves normal automatic weighting and explicit choices outside the default receipt', () => {
  for (const scope of [
    { ...receipt, intakeProfileId: undefined },
    { ...receipt, metricFilter: 'region=west' },
    { ...receipt, step: '15' },
    { ...receipt, start: undefined, end: undefined, windowMode: 'preset' as const },
    {
      ...receipt,
      metricPlan: JSON.stringify({
        version: 1,
        queries: [{ refId: 'a', metric: 'cpu', autoWeight: true }],
        formulas: []
      })
    }
  ])
    expect(catalogRead(scope, true).get('temporalAggregation')).toBe('rollup_auto_weighted_v1:raw');
});

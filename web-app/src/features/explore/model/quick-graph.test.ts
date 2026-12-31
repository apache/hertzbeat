/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import { expect, it } from 'vitest';
import { encodeMetricPlan } from '@/platform/perses';
import { mergeExploreQuery } from './explore-model';
import { buildSubmissionPatch, draftFromQuery } from './explore-submission-model';
import { initialQuickGraphQuery, quickGraphSharePath } from './quick-graph';
import { readQuickGraphTitle } from '@/shared/navigation/quick-graph';

it('restores the applied graph, exact interval, time zone and title from a shared link', () => {
  const query = {
    signal: 'metrics' as const,
    timeRange: 'last-1h' as const,
    query: 'requests',
    serviceName: 'orders',
    aggregation: 'sum',
    timeZone: 'America/New_York',
    start: 1700000000001,
    end: 1700000060002,
    savedView: 'private-history'
  };
  const path = quickGraphSharePath(query, { from: query.start, to: query.end }, 'Orders & API #1');
  const url = new URL(path!, 'http://test.invalid');
  expect(url.searchParams.has('savedView')).toBe(false);
  expect(readQuickGraphTitle(url.hash)).toBe('Orders & API #1');
  expect(initialQuickGraphQuery(url.search, undefined, 10000)).toMatchObject({
    query: 'requests',
    serviceName: 'orders',
    start: query.start,
    end: query.end,
    timeZone: query.timeZone
  });
});

it('opens a fresh graph without interpreting the originating page search as a metric query', () => {
  const query = initialQuickGraphQuery(undefined, { from: 1000, to: 2000 }, 3000);
  expect(query).toMatchObject({ signal: 'metrics', start: 1000, end: 2000 });
  expect(query.query).toBeUndefined();
  expect(readQuickGraphTitle('#saved-views')).toBeUndefined();
});

it('shares a submitted formula when the optional source controls are blank', () => {
  const source = initialQuickGraphQuery('?signal=metrics&query=requests', { from: 1000, to: 2000 }, 4000000);
  const draft = draftFromQuery(source);
  if (draft.signal !== 'metrics') throw new Error('Expected a metric draft');
  const metricPlan = encodeMetricPlan({
    version: 1,
    queries: [{ refId: 'a', metric: 'requests', metricFilter: '', groupBy: '  ', step: '', aggregation: '' }],
    formulas: [{ id: 'f1', expression: 'a + a' }]
  });
  const applied = buildSubmissionPatch({ ...draft, metricPlan });
  if (!applied.valid) throw new Error('Expected a valid composition');
  const query = mergeExploreQuery(source, applied.patch);
  if (query.signal !== 'metrics') throw new Error('Expected metric query');
  const path = quickGraphSharePath(query, { from: 1000, to: 2000 }, 'Double');
  expect(path).toBeDefined();
  const url = new URL(path!, 'https://example.test');
  expect(url.searchParams.get('metricPlan')).toBe(metricPlan);
  for (const key of ['groupBy', 'metricFilter', 'step', 'aggregation']) expect(url.searchParams.has(key)).toBe(false);
});

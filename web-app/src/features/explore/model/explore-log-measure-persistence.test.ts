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

import { expect, it } from 'vitest';
import { DEFAULT_LOG_ANALYSIS, encodeLogAnalysis, parseLogAnalysis } from '@/platform/perses';
import { buildSavedQueryPayload, readSavedQuery } from './explore-saved-query-model';
import { logAnalysisDrilldownPath } from './explore-log-analysis-navigation';
import { parseExploreQuery } from './explore-url-model';
const measure = { function: 'avg' as const, field: 'attribute:duration' };
const query = {
  signal: 'logs' as const,
  timeRange: 'last-30m' as const,
  query: 'a OR b',
  logAnalysis: encodeLogAnalysis({
    ...DEFAULT_LOG_ANALYSIS,
    representation: 'toplist',
    field: 'attribute:status',
    measure,
    order: 'measure-desc'
  })
};
it('restores the toplist, measure, sort and group scope on return from Logs', () => {
  const saved = readSavedQuery(buildSavedQueryPayload(query, 'measure-proof', 'Measure proof', ''));
  expect(saved).toMatchObject({
    kind: 'ready',
    query: { ...query, query: '"a OR b"', searchSyntax: 'structured-v1' }
  });
  if (saved.kind !== 'ready' || saved.query.signal !== 'logs') throw new Error('Expected saved Logs query');
  expect(parseLogAnalysis(saved.query.logAnalysis!)).toMatchObject({
    measure,
    representation: 'toplist',
    order: 'measure-desc'
  });
  const path = logAnalysisDrilldownPath(
    query,
    { from: 1000, to: 2000 },
    { id: 'attribute:status', source: 'attribute', key: 'status' },
    { kind: 'value', value: 'ok', count: 9, buckets: [], measurement: { state: 'ready', sampleCount: 2, value: 5 } }
  );
  const target = parseExploreQuery(new URLSearchParams(path!.split('?')[1]));
  expect(target).toMatchObject({ query: '"a OR b"', searchSyntax: 'structured-v1' });
  if (target.signal !== 'logs') throw new Error('Expected logs');
  expect(JSON.parse(target.logGroupSelection!).groups).toEqual([
    { field: 'attribute:status', kind: 'value', value: 'ok' }
  ]);
  expect(target.returnTo).toBeDefined();
  const back = parseExploreQuery(new URLSearchParams(target.returnTo!.split('?')[1]));
  expect(back).toMatchObject({ ...saved.query, start: 1000, end: 2000 });
  expect(parseLogAnalysis(target.logAnalysis!)).toEqual(DEFAULT_LOG_ANALYSIS);
});
it('preserves SUM throughput through saved queries and exact drilldown return', () => {
  const rateQuery = {
    ...query,
    logAnalysis: encodeLogAnalysis({
      ...DEFAULT_LOG_ANALYSIS,
      representation: 'timeseries',
      field: 'attribute:status',
      measure: { function: 'sum', field: 'attribute:duration' },
      transform: 'throughput',
      order: 'measure-desc'
    })
  };
  const normalizedRateQuery = { ...rateQuery, query: '"a OR b"', searchSyntax: 'structured-v1' };
  expect(readSavedQuery(buildSavedQueryPayload(rateQuery, 'sum-rate', 'SUM rate', ''))).toMatchObject({
    kind: 'ready',
    query: normalizedRateQuery
  });
  const path = logAnalysisDrilldownPath(
    rateQuery,
    { from: 1000, to: 2000 },
    { id: 'attribute:status', source: 'attribute', key: 'status' },
    { kind: 'value', value: 'ok', count: 9, buckets: [] }
  );
  const target = parseExploreQuery(new URLSearchParams(path!.split('?')[1]));
  if (target.signal !== 'logs') throw new Error('Expected logs');
  expect(parseLogAnalysis(target.logAnalysis!)).toEqual(DEFAULT_LOG_ANALYSIS);
  const back = parseExploreQuery(new URLSearchParams(target.returnTo!.split('?')[1]));
  expect(back).toMatchObject({
    logAnalysis: rateQuery.logAnalysis,
    start: 1000,
    end: 2000,
    query: '"a OR b"',
    searchSyntax: 'structured-v1'
  });
});

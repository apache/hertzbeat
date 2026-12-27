/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { describe, expect, it } from 'vitest';
import { buildExplorePath, normalizeExploreReturnTo, parseExploreQuery } from './explore-model';
import { metricExemplarPath, metricExemplarSources } from './metric-exemplars';
import type { MetricExploreQuery } from './explore-query';

const window = { from: 1_700_000_000_000, to: 1_700_000_010_000 };
const query: MetricExploreQuery = {
  signal: 'metrics',
  timeRange: 'last-30m',
  query: 'checkout_latency',
  metricFilter: 'host_name="east"',
  serviceName: 'checkout',
  timeZone: 'UTC'
};
const observation = {
  traceId: '12'.repeat(16),
  spanId: '34'.repeat(8),
  timeUnixNano: String(BigInt(window.to) * 1_000_000n)
};

describe('source metric exemplar navigation', () => {
  it('reads only the historical instants that contributed either occurrence of a repeated local hour', () => {
    const start = Date.parse('2026-11-01T05:30Z'),
      historical = Date.parse('2026-10-31T05:00Z');
    const range = { from: start, to: start + 3_600_000 };
    const multi = {
      ...query,
      metricPlan: JSON.stringify({
        version: 1,
        queries: [{ refId: 'a', metric: 'size', metricFilter: 'team="iris"' }],
        formulas: [{ id: 'f1', expression: 'calendar_shift(a,"-1d","America/New_York")' }]
      })
    };
    expect(metricExemplarSources(multi, range).map(item => item.window)).toEqual([
      range,
      { from: historical, to: historical + 3_600_000 - 1 }
    ]);
  });
  it('freezes the metric window and reopens the exact trace and span', () => {
    const path = metricExemplarPath(query, window, window, observation)!;
    const dest = parseExploreQuery(new URLSearchParams(path.split('?')[1]));
    expect(dest).toMatchObject({ signal: 'traces', traceId: observation.traceId, spanId: observation.spanId });
    expect(dest.end).toBe(window.to + 1);
    const inside = { ...observation, timeUnixNano: String(BigInt(window.from + 1) * 1_000_000n) };
    const exact = new URL(metricExemplarPath(query, window, window, inside)!, 'http://local');
    expect(exact.searchParams.get('start')).toBe(String(window.from));
    expect(exact.searchParams.get('end')).toBe(String(window.to));
    const back = buildExplorePath({ ...query, start: window.from, end: window.to });
    expect(dest.returnTo).toBe(back);
    expect(normalizeExploreReturnTo(back)).toBe(back);
    expect(normalizeExploreReturnTo(back + '&returnTo=%2Fsettings')).toBeUndefined();
    expect(normalizeExploreReturnTo(buildExplorePath(query))).toBeUndefined();
    expect(metricExemplarPath(query, window, window, { ...observation, traceId: null })).toBeUndefined();
    const traceOnly = new URL(
      metricExemplarPath(query, window, window, { ...observation, spanId: null })!,
      'http://local'
    );
    expect(traceOnly.searchParams.get('traceId')).toBe(observation.traceId);
    expect(traceOnly.searchParams.has('spanId')).toBe(false);
  });

  it('preserves each source filter and time shift while returning to the complete composition', () => {
    const multi = {
      ...query,
      metricPlan: JSON.stringify({
        version: 1,
        queries: [
          { refId: 'a', metric: 'size', metricFilter: 'team="a"', timeShiftSeconds: 60 },
          { refId: 'b', metric: 'count', metricFilter: 'team="b"' }
        ],
        formulas: []
      })
    };
    const sources = metricExemplarSources(multi, window);
    expect(sources.map(s => [s.query.query, s.query.metricFilter, s.window.from])).toEqual([
      ['size', 'team="a"', window.from - 60_000],
      ['count', 'team="b"', window.from]
    ]);
    const ex = { ...observation, timeUnixNano: String(BigInt(window.from - 90_000) * 1_000_000n) };
    const dest = new URL(metricExemplarPath(multi, window, sources[0]!.window, ex)!, 'http://local');
    expect(Number(dest.searchParams.get('start'))).toBeLessThanOrEqual(window.from - 90_000);
    expect(dest.searchParams.get('returnTo')).toBe(buildExplorePath({ ...multi, start: window.from, end: window.to }));
  });

  it('uses each distinct historical interval for exemplar reads and keeps the chart time on return', () => {
    const multi = {
      ...query,
      metricPlan: JSON.stringify({
        version: 1,
        queries: [{ refId: 'a', metric: 'queue', metricFilter: 'team="amber"', timeShiftSeconds: 60 }],
        formulas: [
          { id: 'f1', expression: 'hour_before(a)' },
          { id: 'f2', expression: 'timeshift(a, -3600)-a' }
        ]
      })
    };
    const sources = metricExemplarSources(multi, window);
    expect(sources.map(s => [s.refId, s.query.query, s.query.metricFilter, s.window.from, s.window.to])).toEqual([
      ['a', 'queue', 'team="amber"', window.from - 60_000, window.to - 60_000],
      ['a', 'queue', 'team="amber"', window.from - 3_660_000, window.to - 3_660_000]
    ]);
    const historical = sources[1]!.window;
    const at = String(BigInt(historical.from + 13) * 1_000_000n);
    const path = new URL(
      metricExemplarPath(multi, window, historical, { ...observation, timeUnixNano: at })!,
      'http://local'
    );
    expect(path.searchParams.get('start')).toBe(String(historical.from));
    expect(path.searchParams.get('returnTo')).toBe(buildExplorePath({ ...multi, start: window.from, end: window.to }));
  });
});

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

import { describe, expect, it } from 'vitest';
import { histogramSamples } from '@/platform/perses';
import { metricSeries } from './explore-signal-model';
import { metricResultCsv } from './explore-metric-export';

describe('metric result CSV', () => {
  it('exports the reported histogram unit, sum, exact counts and bucket boundaries alongside scalar rows', () => {
    const histogram = {
      count: '9007199254740993',
      sum: '-Inf',
      buckets: [
        [1, '-Inf', '-1.25', '9007199254740993'],
        [3, '-0', '0', '0']
      ]
    };
    const series = metricSeries({
      context: null,
      datasource: 'greptime',
      query: null,
      queryMode: null,
      stats: null,
      emptyStateReason: null,
      errorMessage: null,
      results: {
        refId: 'a',
        status: 200,
        msg: null,
        frames: [
          {
            schema: {
              fields: [
                { name: '__ts__', type: 'time', unit: null },
                { name: '__value__', type: 'histogram', unit: 'ms' }
              ],
              labels: { __name__: 'duration' },
              meta: null
            },
            data: [[1001, histogram]]
          }
        ]
      }
    });
    const scalar = { key: 'a', name: 'ratio', labels: {}, points: [[1002, -0.5]] };
    const rows = metricResultCsv([...series, scalar], { from: 1000, to: 2000 }, null).split('\r\n');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatch(/"histogram_unit","histogram_json"$/u);
    expect(rows[1]).toContain('"1970-01-01T00:00:01.001Z","\'9007199254740993"');
    expect(rows[1]).toContain('"count"');
    expect(rows[1]).toContain('"ms","' + JSON.stringify(histogram).replaceAll('"', '""') + '"');
    expect(rows[2]).toMatch(/,"",""$/u);
    expect(metricResultCsv([scalar], { from: 1000, to: 2000 }, null)).not.toContain('histogram_');
  });

  it('preserves a fractional count that rounds to an integer and leaves an unknown unit empty', () => {
    const histogram = { count: '+99.9999999999999999', sum: 'NaN', buckets: [] };
    const histograms = histogramSamples([[1001, histogram]], 0, 1);
    const series = { key: 'a', name: 'size', labels: {}, points: [[1001, 100]], histograms, unit: 'count' };
    const [, row] = metricResultCsv([series], { from: 1000, to: 2000 }, null).split('\r\n');
    expect(row).toContain(`"'99.9999999999999999"`);
    expect(row).toContain(',"","' + JSON.stringify(histogram).replaceAll('"', '""') + '"');
  });

  it('exports every valid returned point with exact UTC window, values, source and unit', () => {
    const csv = metricResultCsv(
      [
        {
          key: 'a-1',
          refId: 'a',
          name: 'latency',
          unit: 'ms',
          labels: { service: 'checkout', __name__: 'latency' },
          points: [
            [1000, 0.003974855285274746],
            [2000, 0],
            [3000, 'invalid']
          ]
        }
      ],
      { from: 1000, to: 4000 },
      'latency{service="checkout"}'
    );
    const rows = csv.split('\r\n');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toContain('"display_timestamp_utc"');
    expect(rows[1]).toContain('"1970-01-01T00:00:01.000Z","0.003974855285274746"');
    expect(rows[2]).toContain('"1970-01-01T00:00:02.000Z","0"');
    expect(rows[1]).toContain('"a","latency","ms"');
    expect(rows[1]).toContain('"1970-01-01T00:00:01.000Z","1970-01-01T00:00:04.000Z"');
    expect(rows[1]).toContain('"latency{service=""checkout""}"');
    expect(rows[1]).toContain('"{');
  });

  it('escapes labels and protects spreadsheet formulas', () => {
    const csv = metricResultCsv(
      [{ key: 'k', name: '=SUM(1,2)', labels: { host: '=1+1' }, points: [[0, 1]] }],
      { from: 0, to: 1 },
      null
    );
    expect(csv).toContain('"\'=SUM(1,2)"');
    expect(csv).toContain('host');
    expect(csv).toContain('=1+1');
  });

  it('does not silently truncate a result that exceeds the export budget', () => {
    const value = 'x'.repeat(8 * 1024 * 1024);
    expect(() =>
      metricResultCsv([{ key: 'k', name: value, labels: {}, points: [[0, 1]] }], { from: 0, to: 1 }, null)
    ).toThrow(new RangeError('METRIC_CSV_TOO_LARGE'));
  });
});

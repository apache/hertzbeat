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
import type { MetricQueryRow, MetricSeries } from '@/platform/perses';
import { graphAlertOutputs, graphThresholdExpression } from './metric-graph-alert';
import type { IncidentRead, MetricConsole } from './explore-signal-contract';

const control = 'rollup_type_v1:as_count:raw';
const series: MetricSeries[] = [{ key: 'api', name: 'f1', labels: { team: 'api' }, points: [[10000, 0.3]] }];
const rows: MetricQueryRow[] = ['errors', 'requests'].map((metric, index) => ({
  metric,
  refId: index ? 'b' : 'a',
  groupBy: 'team',
  aggregation: 'sum',
  metricFilter: 'stream="' + metric + '"',
  step: '10'
}));
function capture(row: MetricQueryRow): IncidentRead {
  return {
    datasource: 'greptime-sql',
    queryMode: 'type-modifier',
    query: control,
    params: {
      start: '1000',
      end: '61000',
      serviceName: 'checkout',
      query: row.metric,
      filter: row.metricFilter!,
      groupBy: 'team',
      aggregation: 'sum',
      step: '10',
      temporalAggregation: control
    },
    frames: [
      {
        schema: {
          fields: [
            { name: '__ts__', type: 'time', unit: null },
            { name: row.metric, type: 'number', unit: '{request}' }
          ],
          labels: { team: 'api' },
          meta: null
        },
        data: [[10000, 3]]
      }
    ]
  };
}
function output(expression: string, reads: IncidentRead[]) {
  const formula = { id: 'f1', expression };
  const data: MetricConsole = {
    context: null,
    query: null,
    queryMode: 'composition',
    datasource: null,
    results: null,
    stats: null,
    errorMessage: null,
    emptyStateReason: null,
    incidentReads: reads,
    composition: {
      plan: { version: 1, queries: rows, formulas: [formula] },
      sources: rows.map(row => ({ refId: row.refId, state: 'ready', series })),
      formulas: [{ ...formula, state: 'ready', series }]
    }
  };
  return graphAlertOutputs(
    { signal: 'metrics', timeRange: 'last-15m', serviceName: 'checkout' },
    data,
    series,
    { mode: 'chart', hidden: ['a', 'b'] },
    { from: 1000, to: 61000 }
  )[0]!;
}

describe('managed ratio of count sums', () => {
  it.each(['as_count(a) / b.as_count()', 'a.as_count() / as_count(b)'])(
    'retains both applied counts in %s',
    expression => {
      const result = output(expression, rows.map(capture));
      expect(result.unit).toBe('1');
      expect(JSON.parse(graphThresholdExpression(result, 'sum', 300, '>', 0.2)!)).toMatchObject({
        input: { query: 'errors', filter: 'stream="errors"', step: '10', groupBy: 'team' },
        countRatioDenominator: { query: 'requests', filter: 'stream="requests"' },
        sourceUnit: '{request}',
        reducer: 'sum',
        scale: 1,
        windowSeconds: 300
      });
      expect(graphThresholdExpression(result, 'avg', 300, '>', 0.2)).toBeUndefined();
    }
  );

  it('keeps undeclared operand units unknown and declines an ambiguous population', () => {
    const [a, b] = rows.map(capture) as [IncidentRead, IncidentRead];
    for (const read of [a, b]) read.frames[0]!.schema!.fields![1]!.unit = null;
    const expression = 'as_count(a) / as_count(b)';
    const result = output(expression, [a, b]);
    expect(result.unit).toBeUndefined();
    expect(result.windowRead).toMatchObject({ countRatioDenominator: { query: 'requests' } });
    expect(output(expression, [a, a, b]).windowRead).toBeUndefined();
    const capped = { ...b, frames: Array.from({ length: 32 }, () => b.frames[0]!) };
    expect(output(expression, [a, capped]).windowRead).toBeUndefined();
  });

  it('accepts 32 distinct measured groups and requires each count operand to be complete', () => {
    const [a, b] = rows.map(capture) as [IncidentRead, IncidentRead];
    function grouped(read: IncidentRead, size: number) {
      const frame = read.frames[0]!;
      const frames = Array.from({ length: size }, (_, i) => ({
        ...frame,
        schema: { ...frame.schema!, labels: { team: String(i) }, meta: { lastMeasurementAt: '10000' } }
      }));
      return { ...read, frames };
    }
    const paired = (left: IncidentRead, right: IncidentRead) =>
      output('as_count(a) / as_count(b)', [left, right]).windowRead;
    const left = grouped(a, 32);
    const right = grouped(b, 32);
    for (const [n, d] of [
      [32, 32],
      [31, 32],
      [32, 31]
    ] as const)
      expect(paired(grouped(a, n), grouped(b, d))).toBeDefined();
    for (const operand of [a, b]) {
      const full = grouped(operand, 32);
      const frame = full.frames[0]!;
      const bad = [
        grouped(operand, 33),
        { ...full, frames: [frame, ...full.frames.slice(0, -1)] },
        ...[null, { lastMeasurementAt: '999' }, { lastMeasurementAt: '61001' }].map(meta => ({
          ...full,
          frames: [{ ...frame, schema: { ...frame.schema, meta } }, ...full.frames.slice(1)]
        })),
        ...['1', '31', '32'].map(limit => ({ ...full, params: { ...full.params, limit } }))
      ];
      for (const read of bad) expect(operand === a ? paired(read, right) : paired(left, read)).toBeUndefined();
    }
  });

  it('requires the corresponding scalar capture and common scope, unit, cadence and groups', () => {
    const [a, b] = rows.map(capture) as [IncidentRead, IncidentRead];
    for (const read of [
      { ...b, datasource: 'Greptime-promql' },
      { ...b, frames: [] },
      { ...b, frames: [{ ...b.frames[0]!, schema: { ...b.frames[0]!.schema!, labels: null } }] },
      ...['serviceName', 'end', 'groupBy', 'step', 'query', 'filter', 'entityType'].map(key => ({
        ...b,
        params: { ...b.params, [key]: 'different' }
      })),
      { ...b, params: { ...b.params, limit: '1' } },
      ...['By', ''].map(unit => ({
        ...b,
        frames: [
          {
            ...b.frames[0]!,
            schema: {
              ...b.frames[0]!.schema!,
              fields: [b.frames[0]!.schema!.fields![0]!, { ...b.frames[0]!.schema!.fields![1]!, unit }]
            }
          }
        ]
      }))
    ])
      expect(output('as_count(a) / as_count(b)', [a, read]).windowRead).toBeUndefined();
    for (const expression of [
      'a / b',
      'as_count(a) / b',
      'as_rate(a) / as_count(b)',
      '1 / as_count(b)',
      'as_count(a) / (as_count(b) + 1)'
    ])
      expect(output(expression, [a, b]).windowRead).toBeUndefined();
  });
});

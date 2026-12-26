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
import { executeMetricComposition, metricTemporalControl, type MetricPlan, type MetricSeries } from '@/platform/perses';
import type { IncidentRead, MetricConsole } from './explore-signal-contract';
import { graphAlertOutputs, graphThresholdExpression } from './metric-graph-alert';
import { metricResultState } from './explore-signal-model';
import { maximumGraphWindow } from './metric-graph-window';

const series: MetricSeries[] = [
  { key: 'one', name: 'queue', unit: 'ms', labels: { team: 'blue' }, points: [[1000, 0]] }
];
const window = { from: 0, to: 600_000 };
const query = { signal: 'metrics', query: 'queue', timeRange: 'last-30m', step: '60' } as const;
const native = (service: string) =>
  `sum by (team, __name__) ({__name__="queue", service_name="${service}", hertzbeat_workspace_id="work"})`;
const base: MetricConsole = {
  context: null,
  query: native('orders'),
  queryMode: 'promql',
  datasource: 'Greptime-promql',
  stats: null,
  results: null,
  emptyStateReason: null,
  errorMessage: null
};
const composition: MetricConsole = {
  ...base,
  query: 'descriptive result',
  queryMode: 'composition',
  datasource: null,
  composition: {
    plan: {
      version: 1,
      queries: ['a', 'b'].map(refId => ({ refId, metric: 'queue', step: '60', groupBy: 'team' })),
      formulas: [{ id: 'f1', alias: 'Queue difference', expression: 'a - b' }]
    },
    sources: ['orders', 'cart'].map((service, i) => ({
      refId: i === 0 ? 'a' : 'b',
      state: 'ready',
      series,
      provenance: { query: native(service), queryMode: 'promql', datasource: 'Greptime-promql' }
    })),
    formulas: [{ id: 'f1', expression: 'a - b', state: 'ready', series }]
  }
};
const view = { mode: 'chart', hidden: [] } as const;
describe('metric graph threshold draft', () => {
  it('retains both exact selectors and group identities when only the formula is visible', () => {
    const [out] = graphAlertOutputs(query, composition, series, { ...view, hidden: ['a', 'b'] }, window);
    expect(out).toMatchObject({
      id: 'f1',
      name: 'Queue difference',
      unit: 'ms',
      step: 60,
      provider: 'Greptime-promql'
    });
    const expr = graphThresholdExpression(out!, 'avg', 300, '>=', -1.25);
    expect(expr).toContain(native('orders'));
    expect(expr).toContain(native('cart'));
    expect(expr).toContain('[300s:60s]');
    expect(expr).toContain('avg_over_time');
    expect(expr).toMatch(/>= -1.25$/u);
    expect(expr).not.toContain('descriptive result');
  });
  it('keeps an adaptive, window-dependent formula unavailable for threshold monitors', () => {
    const graph = structuredClone(composition);
    graph.composition!.plan.formulas[0]!.expression = 'autosmooth(a)';
    const [output] = graphAlertOutputs(query, graph, series, { ...view, hidden: ['a', 'b'] }, window);
    expect(output).toBeDefined();
    expect(output!.expression).toBeUndefined();
  });

  it('applies the graph display unit to the rolling values and accepts an explicit zero threshold', () => {
    const [out] = graphAlertOutputs(query, base, series, { ...view, hidden: [], chart: { displayUnit: 's' } }, window);
    expect(out?.unit).toBe('s');
    expect(graphThresholdExpression(out!, 'max', 600, '>', 0)).toContain('0.001');
    expect(graphThresholdExpression(out!, 'max', 600, '>', 0)).toMatch(/> 0$/u);
    expect(graphThresholdExpression(out!, 'max', 600, '>', null)).toBeUndefined();
  });
  it('keeps the bounded console cadence for an hour-long graph and each formula operand', () => {
    const hour = { from: 1000, to: 3_601_000 };
    const [raw] = graphAlertOutputs(
      { ...query, source: 'self', step: '2' },
      base,
      series,
      { ...view, hidden: [] },
      hour
    );
    expect(raw?.step).toBe(4);
    const plan = structuredClone(composition);
    for (const row of plan.composition!.plan.queries) row.step = '2';
    const [formula] = graphAlertOutputs(query, plan, series, { ...view, hidden: ['a', 'b'] }, hour);
    expect(graphThresholdExpression(formula!, 'max', 60, '>', 0)).toContain('[60s:4s]');
  });

  it('uses the outer interval for a standalone legacy rollup without an explicit step', () => {
    const input = { ...query, step: undefined, temporalAggregation: 'nested_max_120_after_avg_60' as const };
    const [out] = graphAlertOutputs(input, base, series, { ...view, hidden: [] }, window);
    expect(out?.step).toBe(120);
  });

  it('shifts every source selector after its native range without interpreting quoted label text', () => {
    const shifted = structuredClone(composition);
    const row = shifted.composition!.plan.queries[0]!;
    row.timeShiftSeconds = 60;
    const selector = '{__name__="queue", tenant="one}two"}';
    const second = '{__name__="queue", tenant="other"}';
    shifted.composition!.sources[0]!.provenance!.query = `sum by (team) (rate(${selector}[5m]) or rate(${second}[5m]))`;
    const output = graphAlertOutputs(query, shifted, series, { ...view, hidden: ['a', 'b'] }, window)[0]!;
    expect(output.expression).toContain(`${selector}[5m] offset 60s`);
    expect(output.expression).toContain(`${second}[5m] offset 60s`);
    expect(output.expression).toContain(native('cart'));
  });

  it('drops nonfinite source values before a reciprocal or exponent could turn them into a finite result', () => {
    const altered = structuredClone(composition);
    altered.composition!.plan.formulas[0]!.expression = '1 / pow(a, 0)';
    const output = graphAlertOutputs(query, altered, series, { ...view, hidden: ['a', 'b'] }, window)[0]!;
    expect(output.expression).toContain(`((${native('orders')}) > -Inf) < +Inf`);
  });

  it('composes an authored row offset with a formula shift on each corresponding selector', () => {
    const shifted = structuredClone(composition);
    shifted.composition!.plan.queries[0]!.timeShiftSeconds = 60;
    shifted.composition!.plan.formulas[0]!.expression = 'timeshift(a+b,-97) - hour_before(b)';
    const output = graphAlertOutputs(query, shifted, series, { ...view, hidden: ['a', 'b'] }, window)[0]!;
    expect(output.expression).toContain('service_name="orders", hertzbeat_workspace_id="work"} offset 157s');
    expect(output.expression).toContain('service_name="cart", hertzbeat_workspace_id="work"} offset 97s');
    expect(output.expression).toContain('service_name="cart", hertzbeat_workspace_id="work"} offset 3600s');
  });

  it('binds a measured self graph to its own store for sources and formulas', () => {
    const self = { ...query, source: 'self' as const };
    for (const data of [base, composition]) {
      const outputs = graphAlertOutputs(self, data, series, { ...view, hidden: [] }, window);
      expect(outputs.every(o => o.source === 'self' && o.provider === 'Greptime-promql' && o.expression)).toBe(true);
    }
    const other = { ...base, datasource: 'VictoriaMetrics' };
    expect(graphAlertOutputs(self, other, series, { ...view, hidden: [] }, window)[0]?.expression).toBeUndefined();
  });

  it('replays the measured native rollup controls, group and display unit on a moving window', () => {
    const control = 'rollup_v2:{"mode":"fixed","aggregation":"max","intervalSeconds":15}';
    const executed = JSON.stringify({ query: 'queue', temporalAggregation: control, aggregation: 'sum', limit: 32 });
    const params = {
      query: 'queue',
      groupBy: 'team',
      filter: 'stage="night shift"',
      serviceName: 'checkout',
      temporalAggregation: control,
      aggregation: 'sum',
      start: '0',
      end: '600000',
      step: '15'
    };
    const graph = {
      ...base,
      query: executed,
      datasource: 'greptime-sql',
      queryMode: 'rollup',
      incidentReads: [{ datasource: 'greptime-sql', query: executed, queryMode: 'rollup', params, frames: [] }]
    };
    const [out] = graphAlertOutputs(query, graph, series, { ...view, hidden: [], chart: { displayUnit: 's' } }, window);
    const expression = graphThresholdExpression(out!, 'max', 120, '>=', -0.004);
    expect(expression).toBeDefined();
    const input = { ...params } as Partial<typeof params>;
    delete input.start;
    delete input.end;
    expect(JSON.parse(expression!)).toMatchObject({
      version: 1,
      input,
      sourceUnit: 'ms',
      scale: 0.001,
      windowSeconds: 120,
      reducer: 'max',
      comparator: '>=',
      threshold: -0.004
    });
    expect(graphThresholdExpression(out!, 'max', 1199 * 15, '>', 0)).toBeDefined();
    expect(graphThresholdExpression(out!, 'max', 1199 * 15 + 1, '>', 0)).toBeUndefined();
    expect(graphThresholdExpression(out!, 'max', 21600, '>', 0)).toBeUndefined();
    const [missing] = graphAlertOutputs(
      query,
      { ...graph, incidentReads: [] },
      series,
      { ...view, hidden: [] },
      window
    );
    expect(graphThresholdExpression(missing!, 'max', 120, '>=', 0)).toBeUndefined();
  });

  it('bounds ranked, moving and non-divisible nested windows at their native output cadence', () => {
    const maximum = (input: Record<string, string>) => maximumGraphWindow({ input, offsetSeconds: 0, scale: 1 });
    expect(maximum({ temporalAggregation: 'rank_v1:5:max:desc:raw', step: '10' })).toBe(1199 * 10);
    expect(
      maximum({
        temporalAggregation: 'rollup_v2:{"mode":"moving","aggregation":"sum","intervalSeconds":60}',
        step: '7'
      })
    ).toBe(1199 * 7);
    const plan = {
      mode: 'fixed',
      aggregation: 'sum',
      intervalSeconds: 10,
      layers: [{ kind: 'time', aggregation: 'max', intervalSeconds: 17 }]
    };
    expect(maximum({ temporalAggregation: 'rank_v1:5:max:desc:rollup_v2:' + JSON.stringify(plan) })).toBe(
      1199 * 17 - 10
    );
  });

  it('keeps arbitrary SQL and unobserved units distinguishable', () => {
    const [sql] = graphAlertOutputs(query, { ...base, queryMode: 'sql' }, series, { ...view, hidden: [] }, window);
    expect(sql?.expression).toBeUndefined();
    const [unknown] = graphAlertOutputs(
      query,
      base,
      [{ ...series[0]!, unit: undefined }],
      { ...view, hidden: [] },
      window
    );
    expect(unknown?.unit).toBeUndefined();
  });

  it('uses the reported observation count for a native histogram and rejects mixed frame types', () => {
    const sample = { timestamp: 1000, histogram: { count: 7, sum: '93', buckets: [] } };
    const histogram = { ...series[0]!, unit: 'count', histogramUnit: 'ms', histograms: [sample] };
    const [out] = graphAlertOutputs(query, base, [histogram], { ...view, hidden: [] }, window);
    expect(out).toMatchObject({ histogramCount: true, unit: 'count', expression: `histogram_count(${base.query})` });
    const [mixed] = graphAlertOutputs(query, base, [histogram, series[0]!], { ...view, hidden: [] }, window);
    expect(mixed?.expression).toBeUndefined();
  });

  it('replays a ranked population only for the exact authored source and rank controls', () => {
    const graph = structuredClone(composition);
    graph.composition!.plan.formulas[0]!.expression = 'top5_max(a)';
    const params = { query: 'queue', start: '0', end: '600000', groupBy: 'team', step: '60' };
    const read = { params, query: native('orders'), queryMode: 'promql', datasource: 'Greptime-promql', frames: [] };
    const ranked = { ...read, queryMode: 'rank', params: { ...params, temporalAggregation: 'rank_v1:5:max:desc:raw' } };
    graph.incidentReads = [read, ranked];
    const output = () => graphAlertOutputs(query, graph, series, { ...view, hidden: ['a', 'b'] }, window)[0]!;
    expect(JSON.parse(graphThresholdExpression(output(), 'max', 180, '>', 0)!)).toMatchObject({
      input: { query: 'queue', temporalAggregation: 'rank_v1:5:max:desc:raw', groupBy: 'team', step: '60' }
    });
    ranked.params.groupBy = 'host';
    expect(graphThresholdExpression(output(), 'max', 180, '>', 0)).toBeUndefined();
  });

  it.each([
    ['top5_max(a)', 'rank', 'rank_v1:5:max:desc:', true],
    ["outliers(a, 'mad', 3, 50)", 'outliers', 'outliers_v1:mad:3:50:', false]
  ] as const)(
    'uses the measured legacy rollup behind %s when the ordinary source is unavailable',
    (formula, mode, prefix, nested) => {
      const graph = structuredClone(composition);
      const row = graph.composition!.plan.queries[0]!;
      row.rollup = { aggregation: 'max', intervalSeconds: 10 };
      if (nested) row.nestedRollup = { aggregation: 'min', intervalSeconds: 20 };
      row.semantic_mode = 'native';
      delete row.step;
      graph.composition!.sources[0]!.state = 'storage_unavailable';
      delete graph.composition!.sources[0]!.provenance;
      graph.composition!.plan.formulas[0]!.expression = formula;
      const step = nested ? '20' : '10';
      const temporalAggregation = prefix + (nested ? 'nested_min_20_after_max_10' : 'rollup_max_10');
      const params = {
        query: 'queue',
        groupBy: 'team',
        step,
        semantic_mode: 'native',
        start: '0',
        end: '600000',
        temporalAggregation
      };
      const read = { params, query: native('orders'), datasource: 'Greptime-promql', queryMode: mode, frames: [] };
      graph.incidentReads = [read];
      const draft = (seconds = 120) =>
        graphThresholdExpression(
          graphAlertOutputs(query, graph, series, { ...view, hidden: ['a', 'b'] }, window)[0]!,
          'max',
          seconds,
          '>',
          1
        );
      expect(JSON.parse(draft()!)).toMatchObject({ input: { step, temporalAggregation }, sourceUnit: 'ms' });
      expect(draft(Number(step) * 1199 + 1)).toBeUndefined();
      for (const mismatch of [{ step: '30' }, { limit: '1' }, { semantic_mode: 'combined' }, { groupBy: 'other' }]) {
        graph.incidentReads = [{ ...read, params: { ...params, ...mismatch } }];
        expect(draft()).toBeUndefined();
      }
    }
  );

  it('keeps a reference table filter out of native-only scheduled expressions', () => {
    const graph = structuredClone(composition);
    const row = graph.composition!.plan.queries[0]!;
    row.referenceJoin = { table: 'owners', type: 'inner', field: 'team', column: 'code', columns: ['unit'] };
    const outputs = graphAlertOutputs(query, graph, series, { ...view, hidden: [] }, window);
    for (const id of [row.refId, graph.composition!.plan.formulas[0]!.id]) {
      const output = outputs.find(item => item.id === id)!;
      expect(graphThresholdExpression(output, 'avg', 120, '>', 1)).toBeUndefined();
    }
  });

  it('leaves combined semantic telemetry unavailable for a native-only evaluator', () => {
    const combined: MetricConsole = {
      ...base,
      queryMode: 'semantic',
      datasource: 'greptime-sql',
      query: JSON.stringify({ metric: 'system_load_15', semantic_mode: 'combined' }),
      context: {
        semanticMode: 'combined',
        semanticMetric: 'system_load_15',
        equivalentMetrics: ['system.cpu.load_average.15m', 'system.load.15'],
        start: window.from,
        end: window.to,
        entityId: null,
        entityType: null,
        entityName: null,
        serviceName: null,
        serviceNamespace: null,
        environment: null,
        operationName: null
      }
    };
    const [out] = graphAlertOutputs(
      { ...query, query: 'system.load.15', semantic_mode: 'combined' },
      combined,
      series,
      { ...view, hidden: [] },
      window
    );
    expect(graphThresholdExpression(out!, 'max', 120, '>', 0)).toBeUndefined();
  });

  it('binds an outlier result to its complete execution when the ordinary row has no result', () => {
    const graph = structuredClone(composition);
    graph.composition!.plan.formulas[0]!.expression = "outliers(a, 'mad', 3, 50)";
    const row = graph.composition!.plan.queries[0]!;
    Object.assign(row, { aggregation: 'sum', autoWeight: true, semantic_mode: 'native' });
    graph.composition!.sources[0]!.state = 'storage_unavailable';
    delete graph.composition!.sources[0]!.provenance;
    const params = {
      query: 'queue',
      semantic_mode: 'native',
      start: '0',
      end: '600000',
      aggregation: 'sum',
      groupBy: 'team',
      step: '60',
      temporalAggregation: 'outliers_v1:mad:3:50:raw',
      serviceNamespace: 'orders'
    };
    const read = { params, query: native('orders'), queryMode: 'outliers', datasource: 'Greptime-promql', frames: [] };
    graph.incidentReads = [read];
    const make = () =>
      graphThresholdExpression(
        graphAlertOutputs(
          { ...query, serviceNamespace: 'orders' },
          graph,
          series,
          { ...view, hidden: ['a', 'b'] },
          window
        )[0]!,
        'max',
        120,
        '>',
        40
      );
    const nativePlan = JSON.parse(make()!);
    expect(nativePlan.input).not.toHaveProperty('semantic_mode');
    expect(nativePlan).toMatchObject({
      sourceUnit: 'ms',
      windowSeconds: 120,
      input: { query: 'queue', groupBy: 'team', temporalAggregation: params.temporalAggregation }
    });
    for (const change of [
      { semantic_mode: 'combined' },
      { limit: '1' },
      { groupBy: 'host' },
      { serviceNamespace: 'wrong' },
      { temporalAggregation: 'outliers_v1:mad:5:50:raw' },
      { end: '599999' }
    ]) {
      graph.incidentReads = [{ ...read, params: { ...params, ...change } }];
      expect(make()).toBeUndefined();
    }
    for (const change of [{ datasource: 'greptime-sql' }, { queryMode: 'rank' }, { query: '' }]) {
      graph.incidentReads = [{ ...read, ...change }];
      expect(make()).toBeUndefined();
    }
    graph.incidentReads = [read, read];
    expect(make()).toBeUndefined();
    row.semantic_mode = 'combined';
    graph.incidentReads = [read];
    expect(make()).toBeUndefined();
    graph.incidentReads = [{ ...read, params: { ...params, semantic_mode: 'combined' } }];
    expect(make()).toBeUndefined();
  });

  it('uses the epoch bucket width of a standalone interpolation graph with no explicit step', () => {
    const temporalAggregation =
      'rollup_interpolation_v1:default_zero:auto:300:rollup_v2:{"mode":"fixed","aggregation":"min","intervalSeconds":120}' as const;
    const params = { query: 'queue', start: '0', end: '600000', temporalAggregation };
    const nativeRead = {
      params,
      datasource: 'greptime-sql',
      queryMode: 'interpolation',
      query: temporalAggregation,
      frames: []
    };
    const data = { ...base, ...nativeRead, incidentReads: [nativeRead] };
    const output = graphAlertOutputs(
      { ...query, temporalAggregation, step: undefined },
      data,
      [{ ...series[0]!, sampleOrigins: { 1000: 'observed' } }],
      { ...view, hidden: [] },
      window
    )[0]!;
    expect(output.step).toBe(120);
    expect(graphThresholdExpression(output, 'avg', 60, '>=', 0)).toBeUndefined();
    expect(JSON.parse(graphThresholdExpression(output, 'avg', 120, '>=', 0)!)).toMatchObject({
      input: { temporalAggregation }
    });
  });

  it.each([
    ['fill(a, linear, 17)', 'fill:linear:17'],
    ['a.fill(last)', 'fill:last:300'],
    ['fill(a,zero,0)', 'fill:zero:0'],
    ['fill(a,null)', 'fill:null:300'],
    ['default_zero(a)', 'default_zero:auto:300'],
    ['default_zero(a.fill(null,10))', 'default_zero:null:10']
  ])('binds %s to the executed native read, even when its raw source is empty', (expression, method) => {
    const graph = structuredClone(composition);
    const row = graph.composition!.plan.queries[0]!;
    Object.assign(row, { metric: 'queue ', metricFilter: 'stage="night shift "', timeShiftSeconds: 15, step: '2' });
    graph.composition!.sources[0]!.state = 'empty';
    graph.composition!.plan.formulas[0]!.expression = expression!;
    graph.composition!.formulas[0]!.series = [{ ...series[0]!, sampleOrigins: { 1000: 'observed' } }];
    const control = 'rollup_interpolation_v1:' + method + ':raw';
    const params = {
      query: row.metric,
      filter: row.metricFilter!,
      groupBy: 'team',
      step: '2',
      serviceName: 'orders',
      temporalAggregation: control,
      start: '-15000',
      end: '3585000'
    };
    const read = { params, query: control, queryMode: 'interpolation', datasource: 'greptime-sql', frames: [] };
    graph.incidentReads = [read];
    const output = () =>
      graphAlertOutputs(
        { ...query, serviceName: 'orders' },
        graph,
        series,
        { ...view, hidden: ['a', 'b'], chart: { displayUnit: 's' } },
        { from: 0, to: 3600000 }
      )[0]!;
    const plan = () => graphThresholdExpression(output(), 'avg', 60, '>=', 0);
    expect(output()).toMatchObject({ id: 'f1', step: 4, provider: 'greptime-sql', unit: 's' });
    expect(JSON.parse(plan()!)).toMatchObject({
      offsetSeconds: 15,
      sourceUnit: 'ms',
      scale: 0.001,
      input: {
        query: 'queue',
        filter: params.filter,
        serviceName: 'orders',
        groupBy: 'team',
        temporalAggregation: control,
        step: '4'
      }
    });
    for (const changed of [
      { serviceName: 'other' },
      { limit: '1' },
      { groupBy: 'host' },
      { end: '3584999' },
      { source: 'self' },
      { filter: 'stage=other' },
      { temporalAggregation: control + 'x' },
      { step: '10' }
    ]) {
      graph.incidentReads = [{ ...read, params: { ...params, ...changed } }];
      expect(plan()).toBeUndefined();
    }
    graph.incidentReads = [read, read];
    expect(plan()).toBeUndefined();
  });

  it.each([
    ['as_count(a)', 'as_count', 'greptime-sql', 'By', undefined],
    ['a.as_rate()', 'as_rate', 'greptime-sql', 'By/s', undefined],
    ['as_rate(a)', 'as_rate', 'Greptime-promql', 'By', undefined],
    ['2 * as_rate(a)', 'as_rate', 'greptime-sql', 'By/s', 2],
    ['as_count(a) * -3', 'as_count', 'greptime-sql', 'By', -3],
    ['0 * a.as_rate()', 'as_rate', 'Greptime-promql', 'By', 0]
  ] as const)(
    'binds %s to its exact native representation and displayed unit',
    (expression, modifier, provider, unit, factor) => {
      const graph = structuredClone(composition);
      const row = graph.composition!.plan.queries[0]!;
      Object.assign(row, { metric: 'writes ', step: '2', timeShiftSeconds: 15, metricFilter: 'stage="night"' });
      graph.composition!.plan.formulas[0]!.expression = expression!;
      const displayUnit = unit;
      graph.composition!.formulas[0]!.series = [{ ...series[0]!, unit: displayUnit }];
      const control = 'rollup_type_v1:' + modifier + ':raw';
      const params = {
        query: row.metric,
        step: '2',
        temporalAggregation: control,
        groupBy: 'team',
        filter: row.metricFilter!,
        serviceNamespace: 'orders',
        start: '-15000',
        end: '3585000'
      };
      const fields = [
        { name: '__ts__', type: 'time' as const, unit: null },
        { name: 'writes', type: 'number' as const, unit }
      ];
      const read = {
        params,
        query: control,
        queryMode: 'type-modifier',
        datasource: provider,
        frames: [{ schema: { fields, labels: { team: 'blue' }, meta: {} }, data: [[1000, 2]] }]
      };
      graph.incidentReads = [read];
      const make = () =>
        graphAlertOutputs(
          { ...query, serviceNamespace: 'orders' },
          graph,
          series,
          { ...view, hidden: ['a', 'b'] },
          { from: 0, to: 3600000 }
        )[0]!;
      const expr = () => graphThresholdExpression(make(), 'max', 60, '>', 0);
      expect(make()).toMatchObject({ id: 'f1', provider, unit: displayUnit, step: 4 });
      expect(JSON.parse(expr()!).factor).toBe(factor);
      expect(JSON.parse(expr()!)).toMatchObject({
        sourceUnit: unit,
        offsetSeconds: 15,
        input: {
          query: 'writes',
          temporalAggregation: control,
          step: '4',
          filter: params.filter,
          serviceNamespace: 'orders'
        }
      });
      for (const change of [
        { limit: '1' },
        { groupBy: 'host' },
        { serviceNamespace: 'other' },
        { source: 'self' },
        { end: '3584999' }
      ]) {
        graph.incidentReads = [{ ...read, params: { ...params, ...change } }];
        expect(expr()).toBeUndefined();
      }
      for (const change of [{ queryMode: 'rollup' }, { query: 'different' }, { datasource: 'another-provider' }]) {
        graph.incidentReads = [{ ...read, ...change }];
        expect(expr()).toBeUndefined();
      }
      if (factor !== undefined) {
        const scalar = read.frames[0]!;
        const measured = scalar.schema.fields[1]!;
        for (const frames of [
          [],
          [scalar, { ...scalar, schema: { ...scalar.schema, fields: [fields[0]!, { ...measured, unit: 's' }] } }],
          [{ ...scalar, schema: { ...scalar.schema, fields: [measured] } }]
        ]) {
          graph.incidentReads = [{ ...read, frames }];
          expect(expr()).toBeUndefined();
        }
      }
      graph.incidentReads = [read, read];
      expect(expr()).toBeUndefined();
    }
  );

  it.each([
    ['as_count(a) * -3', -3],
    ['+2 * as_count(a)', 2]
  ] as const)('preserves the measured bytes in the graph and KiB alert for %s', async (expression, factor) => {
    const plan: MetricPlan = {
      version: 1,
      queries: [{ refId: 'a', metric: 'writes', groupBy: 'team', step: '10' }],
      formulas: [{ id: 'f1', expression }]
    };
    const values = [{ ...series[0]!, unit: 'By', points: [[10000, 2048]] }];
    const applied = await executeMetricComposition(plan, row => {
      const control = metricTemporalControl(row);
      return Promise.resolve({
        refId: row.refId,
        state: 'ready',
        series: values,
        provenance: {
          datasource: control ? 'greptime-sql' : 'Greptime-promql',
          query: control ?? native('orders'),
          queryMode: control ? 'type-modifier' : 'promql'
        }
      });
    });
    expect(applied.formulas[0]?.series[0]).toMatchObject({ unit: 'By', points: [[10000, 2048 * factor]] });
    const control = 'rollup_type_v1:as_count:raw';
    const read: IncidentRead = {
      datasource: 'greptime-sql',
      queryMode: 'type-modifier',
      query: control,
      params: { query: 'writes', groupBy: 'team', step: '10', temporalAggregation: control, start: '0', end: '600000' },
      frames: [
        {
          schema: {
            fields: [
              { name: '__ts__', type: 'time', unit: null },
              { name: 'writes', type: 'number', unit: 'By' }
            ],
            labels: { team: 'blue' },
            meta: null
          },
          data: [[10000, 2048]]
        }
      ]
    };
    const [out] = graphAlertOutputs(
      query,
      { ...base, composition: applied, incidentReads: [read] },
      values,
      { ...view, hidden: ['a'], chart: { displayUnit: 'KiB' } },
      window
    );
    expect(out?.unit).toBe('KiB');
    expect(JSON.parse(graphThresholdExpression(out!, 'min', 60, '<', 0)!)).toMatchObject({
      sourceUnit: 'By',
      factor,
      scale: 1 / 1024
    });
  });

  it('treats a reported gauge NaN as a gap and an infinite gauge as an invalid graph', () => {
    const state = (second: string) =>
      metricResultState({
        ...base,
        queryMode: 'type-modifier',
        results: {
          refId: 'A',
          status: 200,
          msg: null,
          frames: [
            {
              schema: {
                fields: [
                  { name: '__ts__', type: 'time', unit: null },
                  { name: '__value__', type: 'number', unit: 'By' }
                ],
                labels: { team: 'measured' },
                meta: null
              },
              data: [
                [1000, '1'],
                [2000, second]
              ]
            }
          ]
        }
      }).kind;
    expect(state('NaN')).toBe('ready');
    expect(state('+Inf')).toBe('contract_error');
  });

  it.each([
    ['diff(a)', 'diff'],
    ['abs(diff(a))', 'abs_diff']
  ] as const)('binds %s to the applied physical observations', (formula, change) => {
    const graph = structuredClone(composition);
    const row = graph.composition!.plan.queries[0]!;
    row.metric = 'queue__depth';
    graph.composition!.plan.formulas[0]!.expression = formula;
    const control = 'rollup_samples:raw';
    const params = {
      query: row.metric,
      temporalAggregation: control,
      groupBy: 'team',
      step: '60',
      start: '0',
      end: '600000'
    };
    const summary = { query: 'queue_depth', temporalAggregation: control, aggregation: 'sum', groupBy: 'team' };
    const read: IncidentRead = {
      params,
      query: JSON.stringify(summary),
      queryMode: 'observations',
      datasource: 'greptime-sql',
      frames: []
    };
    graph.incidentReads = [read];
    const expression = () =>
      graphThresholdExpression(
        graphAlertOutputs(query, graph, series, { ...view, hidden: ['a', 'b'] }, window)[0]!,
        'avg',
        120,
        '>',
        0
      );
    expect(JSON.parse(expression()!)).toMatchObject({
      change,
      input: { query: row.metric, temporalAggregation: control }
    });
    for (const change of [{ aggregation: 'min' }, { groupBy: 'host' }]) {
      graph.incidentReads = [{ ...read, query: JSON.stringify({ ...summary, ...change }) }];
      expect(expression()).toBeUndefined();
    }
    graph.incidentReads = [{ ...read, queryMode: 'promql' }];
    expect(expression()).toBeUndefined();
  });

  it.each([
    ['minimum', '<=', '<'],
    ['maximum', '>=', '>']
  ])('compares both measured series for %s and preserves the matched group', (operation, first, second) => {
    const graph = structuredClone(composition);
    graph.composition!.plan.formulas[0]!.expression = operation + '(a, b)';
    graph.composition!.formulas[0]!.series = [
      ...series,
      { ...series[0]!, unit: undefined, labels: { team: 'left-only' }, points: [[1000, null]], allowsGaps: true }
    ];
    const out = graphAlertOutputs(query, graph, series, { ...view, hidden: ['a', 'b'] }, window)[0]!;
    const expression = graphThresholdExpression(out, 'max', 120, '>', 0);
    expect(expression).toContain(native('orders'));
    expect(expression).toContain(native('cart'));
    expect(expression).toContain(') ' + first + ' (');
    expect(expression).toContain(') ' + second + ' (');
    expect(expression).toContain(' or ');
    expect(expression).toContain(' * 1');
  });

  it('preserves inclusive cutoffs and scalar extrema, including constants on the left', () => {
    const graph = structuredClone(composition);
    graph.composition!.plan.formulas[0]!.expression = 'maximum(-2, minimum(cutoff_max(a, 8), 10))';
    const [output] = graphAlertOutputs(query, graph, series, { ...view, hidden: ['a', 'b'] }, window);
    expect(output?.expression).toContain('clamp_min(');
    expect(output?.expression).toContain('clamp_max(');
    expect(output?.expression).toContain('<= 8');
  });
});

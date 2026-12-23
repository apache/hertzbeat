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

import type { ServiceMapPanelScope } from '@/shared/navigation/service-map-panel';
import type { EndpointChartScope } from '@/shared/navigation/endpoint-chart';
import { validLogColumns, type LogColumn } from './log-column';
import { validTraceColumns, type HertzBeatTraceColumn } from '../runtime/perses-trace-display';
/* Licensed to the Apache Software Foundation (ASF) under the Apache License, Version 2.0. */
import Ajv from 'ajv';
import panelContract from '../../../../../hertzbeat-manager/src/main/resources/perses/panel-v1.json';
import { z } from 'zod';
import { metricViewSchema } from '../metrics/metric-view';

import { dashboardQuerySchema } from './hertzbeat-dashboard-query';
import { dashboardLinksSchema, dashboardPlainTextSchema } from './hertzbeat-dashboard-text';

export const dashboardDisplaySchema = z
  .object({
    name: dashboardPlainTextSchema
      .min(1)
      .max(255)
      .refine(value => value.trim().length > 0 && value.trim() === value),
    description: dashboardPlainTextSchema.max(512).optional()
  })
  .strict();
const emptyOptions = z.object({}).strict();
const scalarOptions = z
  .object({ calculation: z.literal('last-number'), format: z.object({ unit: z.literal('decimal') }).strict() })
  .strict();
const optionsValidator = new Ajv({ ownProperties: true, strictRequired: true, allowUnionTypes: true }).addSchema(
  panelContract
);
function tableOption<T>(kind: 'actions' | 'selection') {
  const validate = optionsValidator.getSchema(panelContract.$id + '#/definitions/' + kind)!;
  return z.custom<T>(value => validate(value) === true).optional();
}
const tableTools = {
  selection: tableOption<{ enabled?: boolean }>('selection'),
  actions: tableOption<{ enabled?: boolean; actionsList: unknown[] }>('actions')
};
const validateMap = optionsValidator.getSchema(panelContract.$id + '#/definitions/HertzBeatServiceMap')!;
const validateEndpointChart = optionsValidator.getSchema(panelContract.$id + '#/definitions/HertzBeatEndpointChart')!;
const panelPluginSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('HertzBeatServiceMap'),
      spec: z.custom<ServiceMapPanelScope>(value => validateMap(value) === true)
    })
    .strict(),
  z
    .object({
      kind: z.literal('HertzBeatEndpointChart'),
      spec: z.custom<EndpointChartScope>(value => validateEndpointChart(value) === true)
    })
    .strict(),
  z
    .object({
      kind: z.literal('TimeSeriesChart'),
      spec: z
        .object({
          metricView: metricViewSchema.optional(),
          visual: z
            .object({ display: z.enum(['line', 'bar']) })
            .strict()
            .optional()
        })
        .strict()
    })
    .strict(),
  z.object({ kind: z.literal('StatChart'), spec: scalarOptions }).strict(),
  z
    .object({ kind: z.literal('GaugeChart'), spec: scalarOptions.extend({ max: z.number().positive().finite() }) })
    .strict(),
  z
    .object({ kind: z.literal('Table'), spec: z.object({ ...tableTools, density: z.literal('compact') }).strict() })
    .strict(),
  z
    .object({
      kind: z.literal('LogsTable'),
      spec: z
        .object({
          ...tableTools,
          columns: z.custom<LogColumn[]>(validLogColumns).optional(),
          density: z.enum(['compact', 'comfortable']).optional(),
          allowWrap: z.boolean().optional(),
          showTime: z.boolean().optional()
        })
        .strict()
    })
    .strict(),
  z
    .object({
      kind: z.literal('TraceTable'),
      spec: z
        .object({
          ...tableTools,
          columns: z.custom<HertzBeatTraceColumn[]>(validTraceColumns).optional(),
          density: z.enum(['compact', 'comfortable']).optional()
        })
        .strict()
    })
    .strict(),
  z.object({ kind: z.literal('TracingGanttChart'), spec: emptyOptions }).strict()
]);
const querySchema = z
  .object({
    kind: z.enum(['TimeSeriesQuery', 'LogQuery', 'TraceQuery']),
    spec: z
      .object({
        plugin: z
          .object({
            kind: z.enum(['HertzBeatTimeSeriesQuery', 'HertzBeatLogQuery', 'HertzBeatTraceQuery']),
            spec: z.object({ version: z.literal(1), query: dashboardQuerySchema }).strict()
          })
          .strict()
      })
      .strict()
  })
  .strict();
const pairs = {
  TimeSeriesChart: ['TimeSeriesQuery', 'HertzBeatTimeSeriesQuery', 'metrics', 'time-series'],
  StatChart: ['TimeSeriesQuery', 'HertzBeatTimeSeriesQuery', 'metrics', 'time-series'],
  GaugeChart: ['TimeSeriesQuery', 'HertzBeatTimeSeriesQuery', 'metrics', 'time-series'],
  Table: ['TimeSeriesQuery', 'HertzBeatTimeSeriesQuery', 'metrics', 'time-series'],
  LogsTable: ['LogQuery', 'HertzBeatLogQuery', 'logs', 'table'],
  TraceTable: ['TraceQuery', 'HertzBeatTraceQuery', 'traces', 'table'],
  TracingGanttChart: ['TraceQuery', 'HertzBeatTraceQuery', 'traces', 'gantt']
} as const;

export const dashboardPanelSchema = z
  .object({
    kind: z.literal('Panel'),
    spec: z
      .object({
        links: dashboardLinksSchema.optional(),
        display: dashboardDisplaySchema,
        plugin: panelPluginSchema,
        queries: z.array(querySchema).max(1)
      })
      .strict()
  })
  .strict()
  .refine(panel => {
    if (panel.spec.plugin.kind === 'HertzBeatEndpointChart' || panel.spec.plugin.kind === 'HertzBeatServiceMap')
      return panel.spec.queries.length === 0;
    const query = panel.spec.queries[0];
    if (!query) return false;
    const plugin = query.spec.plugin;
    const analytical = plugin.spec.query;
    if (analytical.signal === 'logs' && analytical.queryKind === 'analysis') {
      return validLogAnalysisPair(panel.spec.plugin, query, analytical.analysis.representation);
    }
    const actual = [query.kind, plugin.kind, plugin.spec.query.signal, plugin.spec.query.queryKind];
    if (
      ['TimeSeriesChart', 'StatChart', 'GaugeChart', 'Table'].includes(panel.spec.plugin.kind) &&
      actual[3] === 'composition'
    )
      actual[3] = 'time-series';
    if (panel.spec.plugin.kind === 'TraceTable' && ['spans', 'groups'].includes(actual[3]!)) actual[3] = 'table';
    return pairs[panel.spec.plugin.kind].every((value, index) => value === actual[index]);
  }, 'Panel and query plugin must match');

function validLogAnalysisPair(
  visual: z.infer<typeof panelPluginSchema>,
  query: z.infer<typeof querySchema>,
  representation: string
) {
  const chart = representation === 'timeseries';
  return (
    visual.kind === (chart ? 'TimeSeriesChart' : 'LogsTable') &&
    query.kind === (chart ? 'TimeSeriesQuery' : 'LogQuery') &&
    query.spec.plugin.kind === (chart ? 'HertzBeatTimeSeriesQuery' : 'HertzBeatLogQuery') &&
    Object.keys(visual.spec).every(key => chart && key === 'visual')
  );
}

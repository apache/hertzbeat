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
import { isTraceListColumn, validTraceColumns, type HertzBeatTraceColumn } from '../runtime/perses-trace-display';
import Ajv from 'ajv';
import panelContract from '../../../../../hertzbeat-manager/src/main/resources/perses/panel-v1.json';
import type { ScatterChartOptions } from '@perses-dev/scatter-chart-plugin/lib/scatter-chart-model';
import type { PieChartOptions } from '@perses-dev/pie-chart-plugin/lib/pie-chart-model';
import type { GaugeChartOptions } from '@perses-dev/gauge-chart-plugin/lib/gauge-chart-model';
import type { StatChartOptions } from '@perses-dev/stat-chart-plugin/lib/stat-chart-model';
import type { TimeSeriesChartOptions } from '@perses-dev/timeseries-chart-plugin/lib/time-series-chart-model';
import type { TableOptions } from '@perses-dev/table-plugin/lib/models/table-model';
import type { LogsTableOptions } from '@perses-dev/logs-table-plugin/lib/model';
import type { TraceTableOptions } from '@perses-dev/trace-table-plugin/lib/trace-table-model';
import type { TracingGanttChartOptions } from '@perses-dev/tracing-gantt-chart-plugin/lib/gantt-chart-model';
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
const optionsValidator = new Ajv({ ownProperties: true, strictRequired: true, allowUnionTypes: true }).addSchema(
  panelContract
);
function plugin<K extends string, O>(kind: K, options: z.ZodType<O>) {
  const validate = optionsValidator.getSchema(panelContract.$id + '#/definitions/' + kind)!;
  return z
    .object({
      kind: z.literal(kind),
      spec: options.superRefine((value, ctx) => {
        if (!validate(value)) {
          const issue = validate.errors?.[0];
          ctx.addIssue({ code: 'custom', message: [issue?.instancePath, issue?.message].filter(Boolean).join(' ') });
        }
      })
    })
    .strict();
}

const panelPluginSchema = z.discriminatedUnion('kind', [
  plugin(
    'TimeSeriesChart',
    z.custom<TimeSeriesChartOptions & { metricView?: z.infer<typeof metricViewSchema> }>(
      v =>
        v != null && typeof v === 'object' && (!('metricView' in v) || metricViewSchema.safeParse(v.metricView).success)
    )
  ),
  plugin('StatChart', z.custom<StatChartOptions>()),
  plugin('GaugeChart', z.custom<GaugeChartOptions>()),
  plugin('Table', z.custom<TableOptions>()),
  plugin(
    'LogsTable',
    z.custom<LogsTableOptions & { columns?: LogColumn[]; density?: 'compact' | 'comfortable' }>(
      v => v != null && typeof v === 'object' && (!('columns' in v) || validLogColumns(v.columns))
    )
  ),
  plugin(
    'TraceTable',
    z.custom<TraceTableOptions & { columns?: HertzBeatTraceColumn[]; density?: 'compact' | 'comfortable' }>(
      v => v != null && typeof v === 'object' && (!('columns' in v) || validTraceColumns(v.columns))
    )
  ),
  plugin('TracingGanttChart', z.custom<TracingGanttChartOptions>()),
  plugin('BarChart', z.custom<Record<string, unknown>>()),
  plugin('PieChart', z.custom<PieChartOptions>()),
  plugin('HistogramChart', z.custom<Record<string, unknown>>()),
  plugin('HeatMapChart', z.custom<Record<string, unknown>>()),
  plugin('ScatterChart', z.custom<ScatterChartOptions>()),
  plugin('TimeSeriesTable', z.custom<Record<string, unknown>>()),
  plugin('HertzBeatServiceMap', z.custom<ServiceMapPanelScope>()),
  plugin('HertzBeatEndpointChart', z.custom<EndpointChartScope>()),
  plugin('Markdown', z.custom<{ text: string }>())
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
const metricPair = ['TimeSeriesQuery', 'HertzBeatTimeSeriesQuery', 'metrics', 'time-series'] as const;
const tracePair = ['TraceQuery', 'HertzBeatTraceQuery', 'traces', 'table'] as const;
export const dashboardPanelQueryPairs = {
  TimeSeriesChart: metricPair,
  StatChart: metricPair,
  GaugeChart: metricPair,
  Table: metricPair,
  BarChart: metricPair,
  PieChart: metricPair,
  HistogramChart: metricPair,
  HeatMapChart: metricPair,
  TimeSeriesTable: metricPair,
  LogsTable: ['LogQuery', 'HertzBeatLogQuery', 'logs', 'table'],
  TraceTable: tracePair,
  ScatterChart: tracePair,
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
        queries: z.array(querySchema).max(24)
      })
      .strict()
  })
  .strict()
  .refine(({ spec: { queries, plugin } }) => {
    if (plugin.kind === 'Markdown' || plugin.kind === 'HertzBeatServiceMap' || plugin.kind === 'HertzBeatEndpointChart')
      return queries.length === 0;
    if (!queries.length) return false;
    if (
      queries.length > 1 &&
      !queries.every(query => supportsAdditionalPanelQuery(plugin.kind, query.spec.plugin.spec.query))
    )
      return false;
    if (plugin.kind === 'TimeSeriesChart' && plugin.spec.querySettings?.some(q => q.queryIndex >= queries.length))
      return false;
    const pair = dashboardPanelQueryPairs[plugin.kind];
    return queries.every(query => {
      const definition = query.spec.plugin.spec.query;
      if (definition.signal === 'logs' && definition.queryKind === 'analysis') {
        return queries.length === 1 && validLogAnalysisPair(plugin, query, definition.analysis.representation);
      }
      if (query.kind !== pair[0] || query.spec.plugin.kind !== pair[1] || definition.signal !== pair[2]) return false;
      if (!compatibleColumns(plugin, definition.queryKind)) return false;
      if (definition.queryKind === 'composition') return pair[2] === 'metrics';
      if (definition.queryKind === 'spans' || definition.queryKind === 'groups') return plugin.kind === 'TraceTable';
      return pair[3] === definition.queryKind;
    });
  }, 'Panel and query plugin must match');

function compatibleColumns(plugin: z.infer<typeof panelPluginSchema>, queryKind: string) {
  return (
    plugin.kind !== 'TraceTable' ||
    queryKind === 'spans' ||
    !plugin.spec.columns ||
    plugin.spec.columns.every(isTraceListColumn)
  );
}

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

export function supportsAdditionalPanelQuery(kind: string, query: z.infer<typeof dashboardQuerySchema>) {
  if (['HeatMapChart', 'TracingGanttChart', 'Markdown', 'HertzBeatServiceMap', 'HertzBeatEndpointChart'].includes(kind))
    return false;
  if (query.signal === 'logs') return query.queryKind === 'table' && !query.logSort && !query.logCalculatedV2;
  return query.signal === 'metrics' || query.queryKind === 'table';
}

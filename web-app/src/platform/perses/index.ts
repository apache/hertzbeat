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

export { queryHertzBeatData, HERTZBEAT_QUERY_LIMITS } from './datasource/hertzbeat-query-client';
export {
  orderHertzBeatLogRowsForPerses,
  toPersesLogData,
  toPersesTraceSearchData,
  toPersesTraceDetailData
} from './runtime/perses-signal-data';
export {
  dashboardGrids,
  dashboardLayoutSchema,
  validDashboardLayout,
  type DashboardGridItems
} from './model/hertzbeat-dashboard-layout';
export { validDashboardLink } from './model/hertzbeat-dashboard-text';
export type { Link as PersesLink } from '@perses-dev/spec';
export { DashboardAnnotationsContext } from './runtime/dashboard-annotations-context';
export type { AnnotationSpec } from '@perses-dev/spec';

export type {
  HertzBeatQuery,
  HertzBeatLogTableQuery,
  HertzBeatMetricQuery,
  HertzBeatTraceGanttQuery,
  HertzBeatTraceTableQuery
} from './datasource/hertzbeat-query-contract';
export type {
  HertzBeatLogQueryOutcome,
  HertzBeatMetricQueryOutcome,
  HertzBeatTraceGanttQueryOutcome,
  HertzBeatTraceQueryOutcome,
  HertzBeatTraceTableQueryOutcome
} from './runtime/hertzbeat-perses-primitives';
export {
  HertzBeatLogsTableResult,
  HertzBeatMetricTimeSeriesResult,
  HertzBeatTraceTableResult,
  HertzBeatTracingGanttChartResult,
  type HertzBeatPersesPrimitiveMessages
} from './runtime/hertzbeat-perses-primitives';

export { toPersesTimeSeriesData } from './runtime/perses-time-series-model';
export {
  supportsAdditionalPanelQuery,
  dashboardPanelQueryPairs,
  dashboardPanelSchema
} from './model/hertzbeat-dashboard-panel';
export type { ThresholdOptions } from '@perses-dev/components';
export const loadDashboardSnapshot = () => import('./runtime/perses-dashboard-snapshot');
export {
  hertzBeatDashboardProblem,
  parseHertzBeatDashboardDocument,
  type HertzBeatDashboardDocument
} from './model/hertzbeat-dashboard-document';

export { hertzBeatQuerySchema } from './datasource/hertzbeat-query-contract';

export { orderedSignalColumns, useSignalTableLayout } from './runtime/use-signal-table-layout';
export { TRACE_COLUMNS, DEFAULT_TRACE_COLUMNS, isTraceListColumn } from './runtime/perses-trace-display';
export type { HertzBeatTraceColumn, HertzBeatTraceDisplay } from './runtime/perses-trace-display';

export {
  MIN_LOG_COLUMN_WIDTH,
  MAX_LOG_COLUMN_WIDTH,
  MAX_LOG_COLUMNS,
  DEFAULT_LOG_COLUMNS,
  logColumnId,
  logColumnSortField,
  validLogColumns,
  logColumnSchema
} from './model/log-column';
export type { LogColumn, LogColumnControls } from './model/log-column';
export type { HertzBeatLogRow } from './datasource/hertzbeat-query-schema';
export type { HertzBeatLogTableDisplay } from './runtime/perses-log-display';
export type { HertzBeatLogCopyLabels } from './runtime/perses-log-display';
export type { HertzBeatLogColumn } from './runtime/hertzbeat-log-columns';

export { TimeZoneProvider as HertzBeatTimeZoneProvider } from '@perses-dev/components';

export {
  type HertzBeatQueryFailure,
  type HertzBeatMetricCompositionQuery,
  type HertzBeatQueryOutcome
} from './datasource/hertzbeat-query-contract';
export { executeMetricComposition } from './metrics/metric-composition-executor';
export { loadHertzBeatTraceAnalytics, type TraceAnalyticsRequest } from './datasource/hertzbeat-trace-analytics-client';
export { HertzBeatResponseContractError } from './datasource/hertzbeat-response-errors';
export { TraceSpanRows } from './runtime/trace-span-rows';
export { TraceGroupRows } from './runtime/trace-group-rows';
export { metricDisplayScale } from './metrics/metric-display-unit';
export { metricControlWindowLimit, readRollupControl } from './metrics/metric-rollup-plan';
export { visibleMetricSeries, parseMetricView, encodeMetricView, type MetricView } from './metrics/metric-view';
export {
  EXPLORE_METRIC_AGGREGATIONS,
  parseMetricAggregation,
  parseMetricStep,
  isMetricQueryName,
  type OptionalExploreField
} from './metrics/metric-fields';
export {
  compositionSeries,
  metricOutputLabels,
  type MetricSourceResult,
  type MetricComposition
} from './metrics/metric-composition';
export { evaluateMetricComposition } from './metrics/metric-evaluation';
export { MetricSampleTable } from './metrics/metric-sample-table';
export { reduceMetricNumber } from './metrics/metric-number-model';
export { MetricNumberResult, MetricNumberSettings } from './metrics/metric-number-result';
export { MetricRollupFields } from './metrics/metric-rollup-fields';
export { MetricAliasField, MetricAddRowButton } from './metrics/metric-plan-controls';
export { parseMetricFormula, evaluateMetricFormula } from './metrics/metric-formula';
export {
  metricWindowLimit,
  parseMetricPlan,
  encodeMetricPlan,
  metricPlanFromQuery,
  updateMetricQueryRow,
  nextMetricReference,
  metricTemporalControl,
  metricOutputStep,
  validateMetricPlan,
  type MetricPlan,
  type MetricQueryRow
} from './metrics/metric-plan';
export { SignalResultTable } from './runtime/signal-result-table';
export { prepareMetricComparisons } from './metrics/metric-comparison-plan';
export { mergeMetricWindows } from './metrics/metric-calendar-plan';
export { type MetricSeries, type MetricResultState, metricNumber, metricPoints } from './metrics/metric-series';
export { useMetricViewChange } from './metrics/use-metric-view-change';
export { MetricGraphOptions } from './metrics/metric-graph-options';
export { MetricSplitLabelField } from './metrics/metric-split-label-field';
export { splitMetricSeries, metricSplitDomain, metricSplitTitle } from './metrics/metric-split';
export { shiftedMetricWindow, METRIC_TIME_SHIFT_OPTIONS } from './metrics/metric-time-shift';
export {
  traceHistogramSchema,
  traceFacetSchema,
  traceGroupsSchema,
  traceSpanPageSchema,
  type TraceFacetField,
  type TraceHistogram,
  type TraceFacet,
  type TraceGroups,
  type TraceSpanPage,
  type TraceSpanRow,
  type TraceLoad
} from './datasource/hertzbeat-trace-analytics-schema';
export { spanColumnLabel } from './runtime/trace-span-column-label';
export {
  parseTraceView,
  encodeTraceView,
  readTraceView,
  type TraceView,
  DEFAULT_TRACE_VIEW,
  validTraceView
} from './model/hertzbeat-trace-view';
export {
  formatMetricSampleValue,
  buildMetricSampleSnapshot,
  summarizeMetricSeries,
  formatMetricSeriesLabels
} from './metrics/metric-sample-model';
export { metricChartPresentation, metricChartScaleValid } from './metrics/metric-chart-presentation';
export { metricDisplayData } from './metrics/metric-display-data';
export { metricSourceOutcome } from './datasource/hertzbeat-metric-composition';

export {
  hasLogGroupResults,
  logAnalysisDraftSchema,
  type LogAnalysisState,
  DEFAULT_LOG_ANALYSIS,
  parseLogAnalysis,
  encodeLogAnalysis,
  validLogAnalysis,
  logAnalysisResultSchema,
  type LogAnalysisResult,
  type LogAnalysisGroup
} from './logs/log-analysis';

export {
  LOG_MEASURE_FUNCTIONS,
  type LogMeasure,
  validLogMeasurement,
  sameLogMeasure,
  isLogPercentile,
  logMeasureHintKey
} from './logs/log-measure';

export { type LogGrouping, groupingLimit, groupIdentity } from './logs/log-grouping';

export { LOG_ANALYSIS_INTERVALS, validLogIntervalGrid } from './logs/log-interval';

export { logComparisonSchema, type LogComparison } from './logs/log-comparison';

export {
  type LogComparisonResult,
  type LogComparisonGroup,
  logComparisonResultSchema
} from './logs/log-comparison-result';

export { shiftedLogWindow } from './logs/log-timeshift';

export { normalizeLogBucketValue, isPartialLogBucket } from './logs/log-throughput';
export { formulaOnlyValues } from './logs/log-formula-only';
export { formulaOnlySeries } from './runtime/log-analysis/log-formula-only-series';

export { type ComparisonSource, comparisonValues } from './logs/log-comparison-values';

export { parseLogView, encodeLogView, validLogView, resolveLogRowHeight, type LogView } from './logs/log-view';

export type { HertzBeatLogAnalysisQuery } from './datasource/hertzbeat-query-contract';

export { logAnalysisPath, loadLogAnalysis } from './logs/log-analysis-client';
export { logComparisonRequest, loadLogComparison } from './logs/log-comparison-client';
export { logQuerySetRequest, loadLogQuerySet } from './logs/log-query-set-client';
export { logQuerySetValues } from './logs/log-query-set-values';
export {
  addLogFormula,
  addLogSource,
  canMigrateLogQuerySet,
  hasIncompatibleFormulaGrouping,
  migrateLogQuerySet,
  removeLogSource,
  type LogQuerySet,
  type LogQuerySource,
  type LogQueryFormula
} from './logs/log-query-set';
export { LogQuerySetEvidence } from './runtime/log-analysis/log-query-set-evidence';
export type { LogQuerySetResult } from './logs/log-query-set-result';

export type { LogAnalysisEvidence } from './logs/log-analysis-query';

export { logAnalysisGroupLabel, logGroupingFieldLabel } from './runtime/log-analysis/log-grouping-display';
export { formatComparisonTimestamp } from './runtime/log-analysis/log-timeshift-display';
export { formatLogNumericValue } from './runtime/log-analysis/log-throughput-display';

export { type GroupActions, AnalysisGroups } from './runtime/log-analysis/log-analysis-groups';
export { LogMeasureValue, LogAnalysisRankBar } from './runtime/log-analysis/log-measure-value';
export { AdditionalMeasureCells, AdditionalComparisonCells } from './runtime/log-analysis/log-additional-measure-cells';
export { ExploreLogAnalysisTimeseries } from './runtime/log-analysis/log-analysis-timeseries';

export { LogThroughputBucket } from './runtime/log-analysis/log-throughput-bucket';
export { type ComparisonActions, ComparisonTable } from './runtime/log-analysis/log-comparison-table';
export { ExploreLogComparisonTimeseries } from './runtime/log-analysis/log-comparison-timeseries';
export {
  ExploreLogComparisonWindows,
  ExploreLogComparisonFacetWindow
} from './runtime/log-analysis/log-comparison-windows';

export { explorePersesMessages } from './runtime/log-analysis/log-chart-messages';

export { createLogTrendPersesResult as createNativeLogTrendResult } from './runtime/log-analysis/log-chart-adapter';

export { LogBucketChart } from './runtime/log-analysis/log-bucket-chart';
export { LogAnalysisEvidenceView } from './runtime/log-analysis/log-analysis-evidence-view';

export { metricAxisBoundsValid, metricAxisDataExtent, type MetricAxisDomain } from './metrics/metric-axis-domain';
export { metricAxisScaleValid } from './metrics/metric-axis-scale';
export { metricLegendGroup, metricLegendNames } from './metrics/metric-display-data';
export { observationControl } from './metrics/metric-rate-control';
export { NativeHistogramChart } from './runtime/native-histogram-chart';
export { dashboardMetricPresentation } from './runtime/dashboard-metric-presentation';
export { presentDashboardQueryChart, type DashboardChartQuery } from './runtime/dashboard-query-chart';
export { sourceFormat } from './metrics/metric-display-unit';
export {
  hasHistogramSeries,
  histogramSamples,
  nativeHistogramJson,
  shiftHistogramSamples
} from './metrics/native-histogram';

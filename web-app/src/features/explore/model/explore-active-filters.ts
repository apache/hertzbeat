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

import type { TFunction } from 'i18next';

import { readLogNumericRange } from '@/shared/log-numeric-range';
import { QUERY_CONTEXT_FIELDS } from '@/shared/query-context';

import { logGroupSelectionLabel } from './explore-log-group-selection';
import type { ExploreQuery, ExploreQueryPatch } from './explore-model';
import { parseTraceOperation } from './explore-trace-operation';
import { readTraceView } from './explore-trace-view';

type ActiveFilter = { key: keyof ExploreQueryPatch; label: string; locked?: boolean };

function activeFilter(value: unknown, key: keyof ExploreQueryPatch, label: string, locked = false): ActiveFilter[] {
  return value != null && value !== '' && value !== false ? [{ key, label, locked }] : [];
}

function signalActiveFilters(query: ExploreQuery, t: TFunction): ActiveFilter[] {
  if (query.signal === 'metrics') {
    if (query.metricPlan)
      return activeFilter(
        query.operationName,
        'operationName',
        t('explore.operationContext', { value: query.operationName })
      );
    return [
      ...activeFilter(
        query.operationName,
        'operationName',
        t('explore.operationContext', { value: query.operationName })
      ),
      ...contextFilter(query.metricFilter, 'metricFilter', t('exploreMetric.filter'), t),
      ...contextFilter(query.groupBy, 'groupBy', t('exploreMetric.groupBy'), t),
      ...contextFilter(query.aggregation, 'aggregation', t('exploreMetric.aggregation'), t),
      ...activeFilter(
        query.temporalAggregation,
        'temporalAggregation',
        t('exploreMetric.temporalAggregationContext', {
          value: t(`exploreMetric.temporalAggregationValues.${query.temporalAggregation}`)
        })
      ),
      ...contextFilter(query.step, 'step', t('exploreMetric.step'), t)
    ];
  }
  const trace =
    query.signal === 'traces' && query.traceSearchId
      ? activeFilter(query.traceSearchId, 'traceSearchId', t('explore.traceIdContext', { value: query.traceSearchId }))
      : activeFilter(query.traceId, 'traceId', t('explore.traceIdContext', { value: query.traceId }), true);
  if (query.signal === 'logs') return logActiveFilters(query, t, trace);
  const spans = readTraceView(query.traceView)?.population === 'matched_spans';
  const errorLabel = t(spans ? 'exploreTrace.errorSpansOnly' : 'exploreTrace.errorTracesOnly');
  return [
    ...trace,
    ...operationFilter(query.traceOperation, t),
    ...activeFilter(query.spanId, 'spanId', t('explore.spanIdContext', { value: query.spanId }), query.traceId != null),
    ...contextFilter(query.resourceFilter, 'resourceFilter', t('exploreLog.resourceFilter'), t),
    ...contextFilter(query.attributeFilter, 'attributeFilter', t('exploreTrace.attributeFilter'), t),
    ...contextFilter(query.minDurationMs, 'minDurationMs', t('exploreTrace.minDuration'), t),
    ...contextFilter(query.maxDurationMs, 'maxDurationMs', t('exploreTrace.maxDuration'), t),
    ...activeFilter(query.errorOnly, 'errorOnly', errorLabel),
    ...activeFilter(
      query.spanScope,
      'spanScope',
      t('exploreTrace.spanScopeContext', {
        value: query.spanScope ? t(`exploreTrace.spanScopeValues.${query.spanScope}`) : undefined
      })
    ),
    ...activeFilter(query.hideInternal, 'hideInternal', t('exploreTrace.hideInternal'))
  ];
}

function operationFilter(raw: string | undefined, t: TFunction): ActiveFilter[] {
  const operation = parseTraceOperation(raw)?.operationSet;
  if (!operation) return [];
  const first = Array.from(operation.values[0]!);
  const summary = first.length > 64 ? first.slice(0, 64).join('') + '…' : first.join('');
  const label = t('exploreTrace.analytics.fields.operationName') + ' ' + t(`exploreTrace.facets.${operation.match}`);
  const value = operation.values.length > 1 ? summary + ' (+' + (operation.values.length - 1) + ')' : summary;
  return contextFilter(value, 'traceOperation', label, t);
}

function contextFilter(value: unknown, key: keyof ExploreQueryPatch, label: string, t: TFunction) {
  return activeFilter(value, key, t('explore.filterContext', { label, value }));
}

function groupSelectionFilter(raw: string | undefined, t: TFunction): ActiveFilter[] {
  if (raw === undefined) return [];
  return [{ key: 'logGroupSelection', label: logGroupSelectionLabel(raw, t) }];
}

function numericRangeFilter(raw: string | undefined, t: TFunction): ActiveFilter[] {
  if (raw === undefined) return [];
  const range = readLogNumericRange(raw);
  const label = range
    ? `${t('explore.logNumericRange.title')}: ${range.field} [${range.min}, ${range.max}]`
    : t('explore.logNumericRange.invalid');
  return [{ key: 'logNumericRange', label }];
}

function logActiveFilters(query: Extract<ExploreQuery, { signal: 'logs' }>, t: TFunction, trace: ActiveFilter[]) {
  return [
    ...groupSelectionFilter(query.logGroupSelection, t),
    ...numericRangeFilter(query.logNumericRange, t),
    ...contextFilter(query.severityCategory, 'severityCategory', t('explore.severity'), t),
    ...contextFilter(query.severityText, 'severityText', t('explore.originalSeverity'), t),
    ...trace,
    ...activeFilter(query.spanId, 'spanId', t('explore.spanIdContext', { value: query.spanId }), true),
    ...contextFilter(query.resourceFilter, 'resourceFilter', t('exploreLog.resourceFilter'), t),
    ...contextFilter(query.attributeFilter, 'attributeFilter', t('exploreLog.attributeFilter'), t),
    ...activeFilter(query.hideInternal, 'hideInternal', t('exploreLog.hideInternal')),
    ...activeFilter(query.hideNoise, 'hideNoise', t('exploreLog.hideNoise'))
  ];
}

export function queryActiveFilters(query: ExploreQuery, t: TFunction) {
  const signalFilters = signalActiveFilters(query, t);
  const filters = [
    ...activeFilter(
      query.serviceName,
      'serviceName',
      t('explore.serviceContext', { value: query.serviceName }),
      query.signal === 'logs'
    ),
    ...activeFilter(
      query.serviceNamespace,
      'serviceNamespace',
      t('explore.serviceNamespaceContext', { value: query.serviceNamespace }),
      query.signal === 'logs'
    ),
    ...activeFilter(
      query.environment,
      'environment',
      t('explore.environmentContext', { value: query.environment }),
      query.signal === 'logs'
    ),
    ...activeFilter(
      query.collectorId,
      'collectorId',
      t('explore.collectorContext', { value: query.collectorId }),
      query.signal === 'logs'
    ),
    ...activeFilter(
      query.instance,
      QUERY_CONTEXT_FIELDS.instance,
      t('explore.instanceContext', { value: query.instance })
    ),
    ...activeFilter(
      query.endpoint,
      QUERY_CONTEXT_FIELDS.endpoint,
      t('explore.endpointContext', { value: query.endpoint })
    ),
    ...signalFilters
  ];
  return { signalFilters, filters };
}

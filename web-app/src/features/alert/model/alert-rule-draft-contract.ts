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

import { LOG_MONITOR_EXPRESSION_LIMIT } from '@/shared/navigation/log-monitor-draft';
import { PERIODIC_METRIC_EXPRESSION_LIMIT } from '@/shared/navigation/metric-alert-draft';
import type { MetricAlertConditionGroup } from './alert-rule-condition-contract';
import type { AlertRuleWritableSnapshot } from './alert-rule-draft-snapshot';
import type { RealtimeMetricTarget } from './alert-rule-metric-expression';
import type {
  AlertRuleDatasource,
  AlertRuleDatasourceState,
  AlertRuleDataType,
  AlertRuleKind,
  AlertRuleType
} from './alert-rule-types';

export type AlertRulePreviewRequest = {
  type: AlertRuleType;
  datasource: AlertRuleDatasource;
  expr: string;
  end?: number;
  provider?: string;
  source?: 'self';
};

export type MetricAlertAuthoring =
  { mode: 'structured'; condition: MetricAlertConditionGroup } | { mode: 'expert'; condition: string };

export type MetricAlertEditorDraft =
  | { kind: 'unparsed'; expression: string }
  | {
      kind: 'targeted';
      app: string;
      target: RealtimeMetricTarget | null;
      monitorIds: number[];
      monitorLabels: string[];
      authoring: MetricAlertAuthoring;
    };

export type AlertRuleDraft = {
  id?: number;
  name: string;
  kind: AlertRuleKind;
  dataType: AlertRuleDataType;
  expr: string;
  template: string;
  labelsText: string;
  annotations: Record<string, string> | null;
  enable: boolean;
  period: number | null;
  times: number | null;
  /** Transient visual/expression mode shared by realtime metric and log editors. */
  authoringMode?: MetricAlertAuthoring['mode'];
  /** Transient editor evidence; explicit payload builders never serialize it. */
  strategyChanged?: boolean;
  metricEditor?: MetricAlertEditorDraft;
  persisted?: AlertRuleWritableSnapshot;
  metricWindow?: boolean | undefined;
  logMonitor?: { end: number; observed: number | null };
};

export function alertRuleExpressionLimit(draft: AlertRuleDraft) {
  if (usesLogWindow(draft)) return LOG_MONITOR_EXPRESSION_LIMIT;
  return draft.kind === 'periodic' && draft.dataType === 'metric' ? PERIODIC_METRIC_EXPRESSION_LIMIT : 2048;
}

export function boundMetricProvider(draft: AlertRuleDraft | null) {
  return draft?.kind === 'periodic' && draft.dataType === 'metric'
    ? draft.annotations?.hertzbeat_metric_datasource
    : undefined;
}

export function alertRulePreviewBinding(
  draft: AlertRuleDraft
): Pick<AlertRulePreviewRequest, 'datasource' | 'end' | 'provider' | 'source'> {
  if (usesLogWindow(draft)) {
    return { datasource: 'log_window', ...(draft.logMonitor && { end: draft.logMonitor.end }) };
  }
  const provider = boundMetricProvider(draft);
  const self =
    draft.kind === 'periodic' && draft.dataType === 'metric' && draft.annotations?.hertzbeat_metric_source === 'self';
  return {
    datasource: draft.kind === 'periodic' ? periodicQueryLanguage(draft) : 'promql',
    ...(provider && { provider }),
    ...(self && { source: 'self' })
  };
}

export function usesLogWindow(draft: AlertRuleDraft | null) {
  return (
    draft?.kind === 'periodic' &&
    draft.dataType === 'log' &&
    (draft.logMonitor !== undefined || draft.persisted?.datasource === 'log_window')
  );
}

export function usesMetricWindow(draft: AlertRuleDraft | null) {
  return (
    draft?.kind === 'periodic' &&
    draft.dataType === 'metric' &&
    (draft.metricWindow || (!draft.strategyChanged && draft.persisted?.datasource === 'metric_window'))
  );
}

export function periodicQueryLanguage(draft: AlertRuleDraft) {
  if (usesMetricWindow(draft)) return 'metric_window';
  return draft.dataType === 'metric' ? 'promql' : 'sql';
}

export function missingMetricProvider(draft: AlertRuleDraft | null, datasource: AlertRuleDatasourceState) {
  const provider = boundMetricProvider(draft);
  if (!provider || datasource.kind !== 'ready') return provider;
  const available = usesMetricWindow(draft)
    ? datasource.status.metricWindowProviders
    : datasource.status.promqlExecutors;
  return available?.includes(provider) ? undefined : provider;
}

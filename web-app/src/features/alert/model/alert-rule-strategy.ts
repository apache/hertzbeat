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

import { alertRuleLabelValue, updateAlertRuleLabel, type AlertRuleDraft } from './alert-rule-draft';
import { createMetricAlertEditorDraft } from './alert-rule-metric-draft';
import type { AlertRuleDataType, AlertRuleKind } from './alert-rule-types';

function clearGraphBinding(draft: AlertRuleDraft) {
  const window = draft.metricWindow ? { metricWindow: false } : {};
  if (!draft.annotations?.hertzbeat_metric_datasource) return window;
  const annotations = { ...draft.annotations };
  delete annotations.hertzbeat_metric_datasource;
  delete annotations.hertzbeat_metric_unit;
  delete annotations.hertzbeat_metric_source;
  return { ...window, annotations };
}

export const periodicLogStarterExpression =
  "SELECT count(*) AS errorCount FROM hertzbeat_otlp_logs WHERE timestamp >= NOW() - INTERVAL '30 second' AND severity_text = 'ERROR' HAVING count(*) > 2";

/**
 * Retires expressions when the operator crosses evaluation grammars. The
 * previous persisted strategy can no longer justify nullable or stale input.
 */
export function buildAlertRuleStrategyPatch(
  draft: AlertRuleDraft,
  kind: AlertRuleKind,
  dataType: AlertRuleDataType
): Partial<AlertRuleDraft> {
  if (draft.kind === kind && draft.dataType === dataType) return {};
  let labelsText = draft.labelsText;
  labelsText = updateAlertRuleLabel(
    labelsText,
    'alert_mode',
    dataType === 'log' ? alertRuleLabelValue(labelsText, 'alert_mode') : ''
  );
  return {
    kind,
    dataType,
    expr: kind === 'periodic' && dataType === 'log' ? periodicLogStarterExpression : '',
    period: kind === 'periodic' ? (draft.period ?? 300) : draft.period,
    labelsText,
    ...(kind === 'realtime' && dataType === 'metric'
      ? { metricEditor: createMetricAlertEditorDraft(draft.authoringMode) }
      : {}),
    ...clearGraphBinding(draft),
    strategyChanged: true
  };
}

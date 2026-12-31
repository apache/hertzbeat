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

import { useState } from 'react';
import type { ExactTimeWindow } from '@/shared/query-context';
import { isMetricReceiptWindow, type ExploreQuery } from '../model/explore-query';
import { useMetricLabelSuggestions } from './use-metric-label-suggestions';
import { encodeMetricPlan, metricPlanFromQuery, updateMetricQueryRow, type MetricPlan } from '@/platform/perses';
import type { ExploreSubmissionViewModel } from '../model/explore-submission-model';
import { metricMatcherLocks } from '../model/metric-label-matchers';
import { temporalAggregationValue } from '../model/explore-parity-filter-model';

import { useMetricPercentiles } from './use-metric-governance';
import { catalogMetricPatch, metricCatalogScope, type MetricCatalogSelection } from '../model/explore-metric-inventory';

export function useMetricPlanEditor(
  submission: ExploreSubmissionViewModel,
  query?: ExploreQuery,
  window?: ExactTimeWindow
) {
  const [rejectedPlan, setRejectedPlan] = useState<string>();
  const [selectedRef, setSelectedRef] = useState('a');
  const [selectedLabel, setSelectedLabel] = useState('');
  const parsed = readPlan(submission, query);
  const activeRow = parsed?.queries.find(row => row.refId === selectedRef) ?? parsed?.queries[0];
  const scoped = metricDiscoveryScope(query, submission, activeRow);
  const percentileMenu = useMetricPercentiles(scoped);
  const labelKeys = useMetricLabelSuggestions(scoped, window);
  const labelValues = useMetricLabelSuggestions(selectedLabel ? scoped : undefined, window, selectedLabel || undefined);
  if (submission.draft.signal !== 'metrics') return undefined;
  if (!parsed) return { invalid: true as const };
  const plan = parsed;
  const active = activeRow!;
  const activeRef = active.refId;
  const draftKey = JSON.stringify([activeRef, plan]);
  const onChange = (next: MetricPlan) => {
    const value = encodeDraft(next);
    if (value === undefined) {
      setRejectedPlan(draftKey);
      return false as const;
    }
    setRejectedPlan(undefined);
    submission.updateField({ field: 'metricPlan', value });
  };
  const select: MetricCatalogSelection = (metric, metadata) =>
    onChange(updateMetricQueryRow(plan, activeRef, catalogMetricPatch(metric, active, metadata)));
  return {
    catalogRejected: rejectedPlan === draftKey,
    percentileMenu,
    invalid: false as const,
    plan,
    pristine: !submission.draft.metricPlan && !submission.draft.query && Object.keys(submission.errors).length === 0,
    activeRef,
    onActiveRefChange: (ref: string) => {
      setSelectedRef(ref);
      if (ref !== activeRef) {
        setSelectedLabel('');
        setRejectedPlan(undefined);
      }
    },
    labelKeys,
    labelValues,
    discoveryIdentity: JSON.stringify([
      activeRef,
      scoped ? { ...scoped, metricFilter: undefined, metricView: undefined } : undefined,
      window
    ]),
    lockedLabels: metricMatcherLocks(scoped),
    selectedLabel,
    onSelectedLabelChange: setSelectedLabel,
    onChange,
    select
  };
}

function encodeDraft(plan: MetricPlan) {
  try {
    return encodeMetricPlan(plan);
  } catch {
    return undefined;
  }
}

function readPlan(submission: ExploreSubmissionViewModel, query?: ExploreQuery) {
  const draft = submission.draft;
  if (draft.signal !== 'metrics') return undefined;
  try {
    const plan = metricPlanFromQuery({
      ...draft,
      temporalAggregation: temporalAggregationValue(draft.temporalAggregation),
      step: draft.stepSeconds
    });
    // A receipt starts without a selected metric. Both typed and catalog selections must
    // retain the measured samples, even when the catalog later identifies a gauge.
    if (
      !draft.metricPlan &&
      query?.signal === 'metrics' &&
      isMetricReceiptWindow({ ...query, metricFilter: draft.metricFilter })
    ) {
      return updateMetricQueryRow(plan, 'a', { autoWeight: false });
    }
    return plan;
  } catch {
    return undefined;
  }
}

function metricDiscoveryScope(
  query: ExploreQuery | undefined,
  submission: ExploreSubmissionViewModel,
  row: MetricPlan['queries'][number] | undefined
) {
  if (query?.signal !== 'metrics' || !row) return undefined;
  const draft = submission.draft;
  return {
    ...metricCatalogScope(query, draft),
    query: row.metric,
    metricFilter: row.metricFilter
  };
}

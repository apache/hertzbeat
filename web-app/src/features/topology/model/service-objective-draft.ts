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

import { objectiveWindows, type MapSettings, type ObjectiveDefinition, type ObjectiveMode } from './service-context';
import { metricSelection, type MetricSelectionDraft } from './service-objective';

type MetricDefinition = Extract<ObjectiveDefinition, { mode: 'METRIC' }>;
type SliceDefinition = Extract<ObjectiveDefinition, { mode: 'TIME_SLICE' }>['slice'];
export type SliceDraft = Omit<SliceDefinition, 'metric' | 'threshold'> & {
  metric: MetricSelectionDraft;
  threshold: number | null;
};
export type ObjectiveTargetDraft = { windowDays: number; target: number | null };
export type ObjectiveDraft = {
  mode: ObjectiveMode;
  target: number | null;
  days: number;
  good: MetricSelectionDraft;
  bad: MetricSelectionDraft;
  monitorIds: string[];
  slice: SliceDraft;
  additional: ObjectiveTargetDraft[];
};

export function objectiveDraft(base: MapSettings): ObjectiveDraft {
  const definition = base.objective ?? ({ mode: 'REQUESTS' } as const);
  const original = definition.mode === 'METRIC' ? definition : null;
  return {
    mode: definition.mode,
    target: base.targetBasisPoints === null ? null : base.targetBasisPoints / 100,
    days: base.windowDays ?? 7,
    good: metricSelectionDraft(original?.good),
    bad: metricSelectionDraft(original?.bad),
    monitorIds: definition.mode === 'MONITOR' ? definition.monitorIds : [],
    slice: sliceDraft(definition.mode === 'TIME_SLICE' ? definition.slice : undefined),
    additional: (base.additionalTargets ?? []).map(item => ({
      windowDays: item.windowDays,
      target: item.targetBasisPoints / 100
    }))
  };
}

export function objectiveSettings(draft: ObjectiveDraft) {
  const { mode, target, days } = draft;
  const objective = objectiveDefinition(draft);
  const additionalTargets = target === null ? [] : validTargets(days, draft.additional);
  if (
    !objective ||
    !additionalTargets ||
    (mode !== 'REQUESTS' && target === null) ||
    (target !== null && !isTarget(target))
  ) {
    return null;
  }
  return {
    targetBasisPoints: target === null ? null : Math.round(target * 100),
    windowDays: target === null ? null : days,
    objective,
    additionalTargets
  };
}

function validTargets(days: number, candidates: ObjectiveTargetDraft[]) {
  const used = new Set([days]);
  const targets = [];
  for (const { windowDays, target } of candidates) {
    if (target === null || !isTarget(target) || !objectiveWindows.includes(windowDays) || used.has(windowDays))
      return null;
    targets.push({ windowDays, targetBasisPoints: Math.round(target * 100) });
    used.add(windowDays);
  }
  return targets;
}

function isTarget(target: number) {
  return target >= 0.01 && target <= 100;
}

function objectiveDefinition({ mode, good, bad, monitorIds, slice }: ObjectiveDraft): ObjectiveDefinition | undefined {
  switch (mode) {
    case 'REQUESTS':
      return { mode };
    case 'METRIC':
      return metricDefinition(good, bad);
    case 'MONITOR':
      return monitorIds.length > 0 && monitorIds.length <= 20 ? { mode, monitorIds } : undefined;
    case 'TIME_SLICE': {
      const metric = metricSelection(slice.metric);
      return metric && slice.threshold !== null && Number.isFinite(slice.threshold)
        ? { mode, slice: { ...slice, metric, threshold: slice.threshold } }
        : undefined;
    }
  }
}

function sliceDraft(value: SliceDefinition | undefined): SliceDraft {
  return value
    ? { ...value, metric: metricSelectionDraft(value.metric) }
    : {
        metric: metricSelectionDraft(undefined),
        periodMinutes: 1,
        within: 'AVG',
        across: 'AVG',
        comparator: 'LTE',
        threshold: null
      };
}

function metricSelectionDraft(counter: MetricDefinition['good'] | undefined): MetricSelectionDraft {
  return counter
    ? {
        metric: counter.metric,
        labels: Object.entries(counter.labels ?? {})
          .map(([key, value]) => `${key}=${value}`)
          .join('\n')
      }
    : { metric: '', labels: '' };
}

function metricDefinition(
  goodDraft: MetricSelectionDraft,
  badDraft: MetricSelectionDraft
): MetricDefinition | undefined {
  const good = metricSelection(goodDraft);
  const bad = metricSelection(badDraft);
  return good && bad ? { mode: 'METRIC', good, bad } : undefined;
}

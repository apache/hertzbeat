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

import type { ObjectiveEvidence, ObjectiveMode } from './service-context';

const scale = 10_000n;

export function requestObjectiveWindow(
  end: number,
  days: number | null,
  measured: { start?: number | undefined; end?: number | undefined } | null
) {
  return {
    from: measured?.start ?? Math.max(0, end - (days ?? 0) * 86_400_000),
    to: measured?.end ?? end
  };
}

export function requestObjectiveValues(total: number, errors: number, targetBasisPoints: number) {
  if (total === 0) return null;
  const good = total - errors;
  const budget = BigInt(total) * (scale - BigInt(targetBasisPoints));
  const remaining = budget - BigInt(errors) * scale;
  return {
    good,
    successRate: good / total,
    budgetRemainingRate: budget === 0n ? null : Number(remaining) / Number(budget),
    allowedErrors: Number(budget / scale),
    met: remaining >= 0n
  };
}

export function metricObjectiveValues(good: number, bad: number, targetBasisPoints: number) {
  const total = good + bad;
  if (total === 0 || !Number.isFinite(total)) return null;
  const budgetRate = (10_000 - targetBasisPoints) / 10_000;
  const errorRate = bad / total;
  return {
    good,
    successRate: good / total,
    budgetRemainingRate: budgetRate === 0 ? null : 1 - errorRate / budgetRate,
    allowedErrors: total * budgetRate,
    met: budgetRate === 0 ? bad === 0 : errorRate <= budgetRate
  };
}

export function uptimeTargetMet(
  { upMillis, downMillis, unknownMillis }: { upMillis: number; downMillis: number; unknownMillis: number },
  target: number
) {
  const total = upMillis + downMillis + unknownMillis;
  if (requestObjectiveValues(total, downMillis, target)?.met === false) return false;
  if (requestObjectiveValues(total, downMillis + unknownMillis, target)?.met) return true;
  return undefined;
}

const reservedLabels = new Set([
  '__name__',
  'hertzbeat_workspace_id',
  'service_name',
  'service_namespace',
  'deployment_environment_name'
]);

export type MetricSelectionDraft = { metric: string; labels: string };

export function metricSelection(draft: MetricSelectionDraft) {
  const metric = draft.metric.trim();
  if (!/^[A-Za-z_:][A-Za-z0-9_:]{0,255}$/.test(metric)) return null;
  const lines = draft.labels.split(/\r?\n/).filter(line => line.trim());
  if (lines.length > 16) return null;
  const labels = new Map<string, string>();
  for (const line of lines) {
    const delimiter = line.indexOf('=');
    if (delimiter < 1) return null;
    const key = line.slice(0, delimiter).trim();
    const value = line.slice(delimiter + 1);
    if (!validCounterLabel(key, value) || labels.has(key)) return null;
    labels.set(key, value);
  }
  return { metric, labels: Object.fromEntries(labels) };
}

function validCounterLabel(key: string, value: string) {
  return (
    /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(key) &&
    !reservedLabels.has(key) &&
    value.length <= 256 &&
    !Array.from(value).some(character => {
      const code = character.charCodeAt(0);
      return code <= 31 || (code >= 127 && code <= 159);
    })
  );
}

export function objectiveResult(data: ObjectiveEvidence, target: number, mode: ObjectiveMode) {
  if (mode === 'MONITOR' || mode === 'TIME_SLICE') {
    const uptime = data.objectiveUptime;
    if (uptime?.status !== 'MEASURED') return null;
    const total = uptime.upMillis + uptime.downMillis;
    const values = requestObjectiveValues(total, uptime.downMillis, target);
    return values ? { total, errors: uptime.downMillis, values, met: uptimeTargetMet(uptime, target) } : null;
  }
  if (mode === 'METRIC') {
    if (data.objectiveMetrics?.status !== 'MEASURED') return null;
    const { good, bad } = data.objectiveMetrics;
    const values = metricObjectiveValues(good, bad, target);
    return values ? { total: good + bad, errors: bad, values, met: values.met } : null;
  }
  const requests = data.objectiveRequests;
  if (!requests) return null;
  const values = requestObjectiveValues(requests.total, requests.errors, target);
  return values ? { total: requests.total, errors: requests.errors, values, met: values.met } : null;
}

export function objectiveFeedback(data: ObjectiveEvidence, mode: ObjectiveMode) {
  if (mode === 'METRIC' && data.objectiveMetrics?.status === 'MEASURED') return 'serviceMap.context.noEvents';
  const missing = {
    REQUESTS: data.objectiveRequests,
    METRIC: data.objectiveMetrics?.status === 'NO_SAMPLES',
    MONITOR: data.objectiveUptime?.status === 'NO_SAMPLES',
    TIME_SLICE: data.objectiveUptime?.status === 'NO_SAMPLES'
  };
  if (missing[mode]) return 'serviceMap.noSamples';
  return 'common.unavailable';
}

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
import { isMetricQueryName } from '@/platform/perses';
import { onboardingScopeFilter } from '@/shared/query-context/onboarding-scope';

import { handoffScope } from './instrumentation-handoff';
import type { DetectionResponse } from './instrumentation-v2-contract';

const scopeFields = [
  'serviceName',
  'serviceNamespace',
  'environment',
  'collectorId',
  'instance',
  'endpoint',
  'start',
  'end'
] as const;

type Scope = Partial<Record<(typeof scopeFields)[number], string | number | null | undefined>>;
type Inventory = {
  context: Scope | null;
  truncated: boolean;
  items: { metricName: string; lastSampleAt?: number | null | undefined }[];
};

export function receiptMetricRequest(detection: DetectionResponse | undefined) {
  const evidence = detection?.signals?.metrics;
  if (!detection || evidence?.status !== 'received' || !evidence.lastReceivedAt) return undefined;
  const context = detection.queryJumpContext;
  const start = context.startedAt;
  const end = Math.max(start + 1, evidence.lastReceivedAt);
  if (end > Math.min(context.detectedAt, detection.context.windowEndAt)) return undefined;
  const scope = handoffScope(context);
  return {
    ...scope,
    start,
    end,
    signal: 'metrics' as const,
    timeRange: 'last-30m' as const,
    metricFilter: onboardingScopeFilter('metrics', scope) || undefined
  };
}

export function receiptMetricName(scope: Scope, at: number, inventory: Inventory) {
  const { context, truncated, items } = inventory;
  if (!context || truncated || scopeFields.some(field => (scope[field] ?? null) !== (context[field] ?? null))) return;
  // Instruments in a single collection can be timestamped milliseconds apart.
  const [item] = items;
  if (items.length !== 1 || !item || item.lastSampleAt !== at || !isMetricQueryName(item.metricName)) return;
  return item.metricName;
}

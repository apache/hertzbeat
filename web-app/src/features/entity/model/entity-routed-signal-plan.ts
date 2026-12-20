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

import { readCatalogDeployment } from '@/shared/navigation/catalog-deployment';
import { normalizeInvestigationTimeZone } from '@/shared/query-context';
import { hasExactTimeWindowFields, parseExactTimeWindow } from '@/shared/time';
import type { EntityDetail, EntityRecord } from './entity-contract';
import { createEntitySignalPlan } from './entity-signal-view-model';

type EntitySignalSource = EntityDetail | EntityRecord;

export function safeSignalPlan(
  source: EntitySignalSource | undefined,
  window: { from: number; to: number } | undefined,
  timeZone: string,
  params: URLSearchParams
) {
  if (!source || !window) return undefined;
  try {
    const interval = evidenceWindow(window, params);
    if (!interval) return undefined;
    const route = routedSignalParameters(interval, timeZone, params);
    if (!route) return undefined;
    return createEntitySignalPlan(
      source,
      route.window,
      route.timeZone,
      route.traceId,
      route.spanId,
      route.telemetrySource,
      route.deployment
    );
  } catch {
    return undefined;
  }
}

function evidenceWindow(window: { from: number; to: number }, params: URLSearchParams) {
  if (!hasExactTimeWindowFields(params)) return window;
  if (params.getAll('start').length !== 1 || params.getAll('end').length !== 1) return undefined;
  return parseExactTimeWindow(params);
}

function routedSignalParameters(window: { from: number; to: number }, timeZone: string, params: URLSearchParams) {
  const sources = params.getAll('source');
  const deployment = readCatalogDeployment(params);
  if (params.get('deployment') === 'observed' && !deployment) return undefined;
  return {
    window,
    timeZone: deployment?.timeZone ?? timeZone,
    traceId: params.get('traceId') ?? undefined,
    spanId: params.get('spanId') ?? undefined,
    telemetrySource: sources.length > 1 ? 'invalid' : sources[0],
    deployment: deployment
      ? {
          serviceName: deployment.serviceName,
          serviceNamespace: deployment.serviceNamespace ?? undefined,
          environment: deployment.environment ?? undefined
        }
      : undefined
  };
}

function resolveBrowserTimeZone() {
  const candidate = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return normalizeInvestigationTimeZone(candidate) ?? 'UTC';
}

export function resolveInvestigationTimeZone(routedTimeZone: string | null) {
  return normalizeInvestigationTimeZone(routedTimeZone) ?? resolveBrowserTimeZone();
}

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

import type { ServiceDirectoryPage } from '@/features/services';
import { buildObservedRecordPath } from '@/shared/navigation/catalog-deployment';
import { buildServicesPath, servicesExactWindow } from '@/shared/navigation/services-path';
import { hasExactTimeWindowFields, parseExactTimeWindow } from '@/shared/time';
import type { EntityQuery } from './entity-contract';
import { catalogTime, readObservedPage } from './entity-query';
import type { EntityRegistrationView } from './entity-registration-model';
import { resolveInvestigationTimeZone } from './entity-routed-signal-plan';

export function catalogObservationPlan(
  query: EntityQuery,
  params: URLSearchParams,
  fallback: { from: number; to: number }
) {
  const { type, status, owner, source, lifecycle, tier, system, search, environment } = query;
  if ((type && type !== 'service') || [status, owner, source, lifecycle, tier, system].some(Boolean))
    return { kind: 'hidden' } as const;
  const time = catalogTime(params);
  const window = hasExactTimeWindowFields(time) ? parseExactTimeWindow(time) : fallback;
  const zone = time.get('timeZone');
  if (!window || zone === '' || !servicesExactWindow({ start: window.from, end: window.to }))
    return { kind: 'invalid' } as const;
  return {
    kind: 'ready',
    timeZone: resolveInvestigationTimeZone(zone),
    pageIndex: readObservedPage(params),
    scope: {
      start: window.from,
      end: window.to,
      ...(search ? { search } : {}),
      ...(environment ? { environment } : {})
    }
  } as const;
}

type Plan = Extract<ReturnType<typeof catalogObservationPlan>, { kind: 'ready' }>;
export function catalogObservationRow(row: ServiceDirectoryPage['content'][number], plan: Plan, returnTo: string) {
  const { identity, entity, registrationConflict, registrationDetached } = row;
  const { serviceName, serviceNamespace, deploymentEnvironment: environment } = identity;
  const { start, end } = plan.scope;
  const deployment = {
    serviceName,
    serviceNamespace: serviceNamespace ?? undefined,
    environment: environment ?? undefined,
    start,
    end,
    timeZone: plan.timeZone
  };
  const path = entity
    ? buildObservedRecordPath(entity.id, deployment, returnTo)
    : buildServicesPath({ ...deployment, observed: true });
  const status = entity ? 'registered' : registrationConflict ? 'conflict' : registrationDetached ? 'detached' : 'new';
  return {
    key: row.nodeId ?? JSON.stringify([serviceName, serviceNamespace, environment]),
    path,
    serviceName,
    serviceNamespace,
    environment,
    status,
    profile: row.profile,
    timeZone: plan.timeZone,
    signals: row.signals ?? []
  } as const;
}

export type CatalogObservationView = {
  kind: 'ready' | 'loading' | 'error' | 'permission' | 'unavailable' | 'invalid' | 'scope_too_large';
  timeLabel: string;
  returnTo: string;
  rows: ReturnType<typeof catalogObservationRow>[];
  total: number;
  pageIndex: number;
  changePage: (page: number) => void;
  reset: () => void;
  registration: EntityRegistrationView | undefined;
};

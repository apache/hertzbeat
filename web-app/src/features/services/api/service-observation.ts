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

import { apiMessageGet } from '@/core/http/api-message';
import { servicesExactWindow, type ServicesQuery } from '@/shared/navigation/services-path';
import { serviceObservationPageSchema, type ServiceIdentity } from '../model/service-observation';

export async function loadServiceObservation(query: ServicesQuery, workspaceId: string, signal?: AbortSignal) {
  const window = servicesExactWindow(query);
  if (!window || !workspaceId || !query.serviceName) throw new Error('Missing service observation scope');
  const params = new URLSearchParams({
    start: String(window.from),
    end: String(window.to),
    serviceName: query.serviceName
  });
  if (query.environment) params.set('environment', query.environment);
  if (query.serviceNamespace) params.set('serviceNamespace', query.serviceNamespace);
  const page = await fetchPerformancePage(params, signal);
  return exactObservation(page, query, workspaceId, window);
}

function exactObservation(
  page: Awaited<ReturnType<typeof fetchPerformancePage>>,
  query: ServicesQuery,
  workspaceId: string,
  window: { from: number; to: number }
) {
  const row = page.content[0];
  if (
    page.state !== 'ready' ||
    page.window.start !== window.from ||
    page.window.end !== window.to ||
    page.pageIndex !== 0 ||
    page.content.length > 1 ||
    (row && !matchesIdentity(row.identity, query, workspaceId))
  )
    throw new Error('Observation scope mismatch');
  return row ?? null;
}

async function fetchPerformancePage(params: URLSearchParams, signal?: AbortSignal) {
  return serviceObservationPageSchema.parse(
    await apiMessageGet(`/api/entities/services/observations/directory?${params}`, signal ? { signal } : undefined)
  );
}

function matchesIdentity(identity: ServiceIdentity | null, query: ServicesQuery, workspaceId: string) {
  return (
    identity !== null &&
    identity.workspaceId === workspaceId &&
    identity.serviceName === query.serviceName &&
    identity.serviceNamespace === (query.serviceNamespace ?? null) &&
    identity.deploymentEnvironment === (query.environment ?? null)
  );
}

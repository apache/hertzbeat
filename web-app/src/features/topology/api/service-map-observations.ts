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

import { z } from 'zod';
import { ApiMessageError, apiMessageGet, apiMessagePost } from '@/core/http/api-message';
import { serviceProfileHealth, serviceProfileSchema } from '@/shared/service-catalog/service-profile';
import { peerBasis, type TopologyGraph, type TopologyNode } from '../model/topology-contract';
import type { TopologyQuery } from '../model/topology-model';

const numeric = z.number().finite().nonnegative();
const summary = z.object({
  requestRatePerSecond: numeric,
  requestCount: numeric,
  errorRate: numeric,
  errorCount: numeric,
  latencyAverageMs: numeric.nullable(),
  latencyP95Ms: numeric.nullable()
});
const observed = z.object({
  nodeId: z.string().min(1),
  identity: z.object({
    entityId: z
      .string()
      .regex(/^[1-9]\d*$/u)
      .refine(id => Number.isSafeInteger(Number(id)))
      .nullable(),
    serviceName: z.string(),
    serviceNamespace: z.string().nullable(),
    deploymentEnvironment: z.string().nullable()
  }),
  profile: serviceProfileSchema,
  summary: summary.nullable()
});
const profilePage = z.object({ services: z.array(observed).max(500), partial: z.boolean() });

type ProfilePage = z.output<typeof profilePage> & { unavailable?: boolean };

async function readProfiles(request: Promise<unknown>, signal?: AbortSignal): Promise<ProfilePage> {
  try {
    return profilePage.parse(await request);
  } catch (error) {
    if (signal?.aborted || !(error instanceof ApiMessageError) || error.status === 401 || error.status === 403) {
      throw error;
    }
    return { services: [], partial: false, unavailable: true };
  }
}

export async function loadMapProfiles(query: TopologyQuery, signal?: AbortSignal) {
  const params = new URLSearchParams({
    start: String(query.window!.from),
    end: String(query.window!.to),
    hideInternal: String(query.hideInternal ?? true)
  });
  if (query.environment && query.environment !== 'all') params.set('environment', query.environment);
  return readProfiles(
    apiMessageGet('/api/entities/services/observations/map?' + params.toString(), signal ? { signal } : undefined),
    signal
  );
}

export async function completeMapProfiles(
  graph: TopologyGraph,
  page: ProfilePage,
  query: TopologyQuery,
  signal?: AbortSignal
) {
  if (page.unavailable && !graph.nodes.length)
    throw new ApiMessageError('Service profiles unavailable', { status: 503 });
  if (page.unavailable) return mergeMapProfiles(graph, page, query);
  const requested = requestedProfiles(graph, page, query);
  const eligible = requested.filter(identity =>
    Object.values(identity).every(value => value.length <= 128 && !/\p{Cc}/u.test(value))
  );
  const services = [...page.services];
  let unavailable = eligible.length < requested.length;
  for (let start = 0; start < eligible.length; start += 100) {
    const batch = eligible.slice(start, start + 100);
    const result = await readProfiles(
      apiMessagePost(
        '/api/entities/services/observations/map/profiles',
        {
          start: query.window!.from,
          end: query.window!.to,
          hideInternal: query.hideInternal ?? true,
          services: batch
        },
        signal ? { signal } : undefined
      ),
      signal
    );
    services.push(...result.services);
    unavailable ||= !!result.unavailable;
  }
  return mergeMapProfiles(graph, { ...page, services, unavailable }, query);
}

function requestedProfiles(graph: TopologyGraph, page: ProfilePage, query: TopologyQuery) {
  const seen = new Set(page.services.map(row => row.nodeId));
  const missing = graph.nodes.filter(node => !seen.has(node.id) && !peerBasis(node));
  const requested = missing.map(node => ({
    name: node.observation?.name ?? node.entityName,
    namespace: node.namespace,
    environment: node.environment
  }));
  if (
    page.partial &&
    query.centerService &&
    query.centerNodeId &&
    query.environment !== 'all' &&
    !seen.has(query.centerNodeId) &&
    !missing.some(node => node.id === query.centerNodeId)
  ) {
    requested.push({
      name: query.centerService,
      namespace: query.centerNamespace ?? '',
      environment: query.environment ?? ''
    });
  }
  return requested;
}

function includeIsolatedServices(graph: TopologyGraph, query: TopologyQuery) {
  return (
    !graph.partialReasons.includes('edge_page') &&
    !query.focusEntityId &&
    !query.relationType &&
    (!graph.edgePage.pageSize || !query.pageIndex)
  );
}

function mergeMapProfiles(graph: TopologyGraph, page: ProfilePage, query: TopologyQuery): TopologyGraph {
  const nodes = new Map<string, TopologyNode>(
    graph.nodes.map(n => [n.id, { ...n, health: 'unknown', redMetrics: profileMetrics(null) }] as const)
  );
  const includeIsolated = includeIsolatedServices(graph, query);
  for (const row of page.services) {
    const existing = query.focusEntityId ? registeredService(nodes, row) : nodes.get(row.nodeId);
    if (!existing && (!includeIsolated || !matchesCenter(row, query))) continue;
    const node = profileNode(row, existing);
    nodes.set(node.id, node);
  }
  const reasons = new Set(graph.partialReasons);
  if (page.partial) reasons.add('entity_seed_limit');
  if (page.unavailable) reasons.add('service_profiles');
  return {
    ...graph,
    nodes: [...nodes.values()],
    partial: graph.partial || reasons.size > 0,
    partialReasons: [...reasons]
  };
}

type ProfileRow = z.output<typeof observed>;

// Entity graphs use the registered resource ID. Observation rows use a logical service ID.
function registeredService(nodes: ReadonlyMap<string, TopologyNode>, { identity }: ProfileRow) {
  if (!identity.entityId) return undefined;
  const node = nodes.get(identity.entityId);
  if (
    node?.entityType !== 'service' ||
    peerBasis(node) ||
    String(node.entityId) !== identity.entityId ||
    node.entityName !== identity.serviceName ||
    node.namespace !== (identity.serviceNamespace ?? '') ||
    node.environment !== (identity.deploymentEnvironment ?? '')
  )
    return undefined;
  return node;
}

function matchesCenter(row: ProfileRow, query: TopologyQuery) {
  return (
    !query.centerService ||
    (row.identity.serviceName === query.centerService &&
      (query.centerNamespace === undefined || query.centerNamespace === (row.identity.serviceNamespace ?? '')))
  );
}
function profileNode(row: ProfileRow, existing: TopologyNode | undefined): TopologyNode {
  const { identity, profile } = row;
  const observation = {
    name: identity.serviceName,
    namespace: identity.serviceNamespace ?? '',
    environment: identity.deploymentEnvironment ?? '',
    profile
  };
  return {
    id: row.nodeId,
    entityType: 'service',
    focus: false,
    evidenceBadges: ['otlp-trace-call'],
    ...existing,
    entityId: existing?.entityId ?? (identity.entityId === null ? null : Number(identity.entityId)),
    entityName: observation.name,
    namespace: observation.namespace,
    environment: observation.environment,
    observation,
    health: serviceProfileHealth(profile),
    redMetrics: profileMetrics(row.summary)
  };
}
function profileMetrics(red: ProfileRow['summary']) {
  return {
    requestRatePerSecond: red ? red.requestRatePerSecond : null,
    requestCount: red ? red.requestCount : null,
    errorRate: red ? red.errorRate : null,
    errorCount: red ? red.errorCount : null,
    latencyP95Ms: red?.latencyP95Ms ?? null,
    latencyAvgMs: red?.latencyAverageMs ?? null
  };
}

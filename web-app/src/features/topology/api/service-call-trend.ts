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
import { apiMessageGet } from '@/core/http/api-message';
import type { ExactTimeWindow } from '@/shared/query-context';
import { peerBasis, type TopologyNode } from '../model/topology-contract';

import { callMeasurementsSchema } from './topology-schema';

const bucket = z.object({
  start: z.number().int(),
  requests: z.number().int().nonnegative(),
  errors: z.number().int().nonnegative(),
  latencyP95Ms: z.number().nonnegative().nullable(),
  measurements: callMeasurementsSchema.nullish()
});

export function serviceTrendParams(
  window: ExactTimeWindow,
  source: TopologyNode,
  target?: TopologyNode,
  hideInternal?: boolean
) {
  const params = new URLSearchParams({
    start: String(window.from),
    end: String(window.to),
    serviceName: source.observation?.name ?? source.entityName
  });
  if (source.namespace) params.set('serviceNamespace', source.namespace);
  if (source.environment) params.set('environment', source.environment);
  if (target) {
    params.set('targetName', target.observation?.name ?? target.entityName);
    if (target.namespace) params.set('targetNamespace', target.namespace);
    if (target.environment) params.set('targetEnvironment', target.environment);
  }
  const endpoint = target ?? source;
  const basis = peerBasis(endpoint);
  if (basis) {
    params.set('hideInternal', String(hideInternal !== false));
    params.set('peerTechnology', endpoint.entityType);
    params.set('peerBasis', basis);
  }
  return params;
}
export async function loadServiceTrend(params: URLSearchParams, signal: AbortSignal) {
  return z
    .array(bucket)
    .max(25)
    .parse(await apiMessageGet('/api/entities/services/observations/trend?' + params.toString(), { signal }));
}

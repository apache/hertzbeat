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
import { apiMessageGet, apiMessagePut } from '@/core/http/api-message';

import type { DependencyScope, DependencyChange } from '../model/service-dependency';

const endpoint = '/api/entities/services/dependency-decisions';
const decision = z.object({
  id: z.number().int().positive().safe(),
  edgeId: z.string().min(1).nullish(),
  mode: z.enum(['ignore', 'retarget', 'declare']),
  peerName: z.string().nullish(),
  targetEntityId: z.number().int().positive().safe().nullish(),
  targetName: z.string().nullish(),
  revision: z.number().int().nonnegative().safe()
});
export async function loadDependencyDecisions(scope: DependencyScope, signal?: AbortSignal) {
  const params = new URLSearchParams({ serviceName: scope.serviceName });
  if (scope.serviceNamespace) params.set('serviceNamespace', scope.serviceNamespace);
  if (scope.environment) params.set('environment', scope.environment);
  return decision.array().parse(await apiMessageGet(`${endpoint}?${params}`, signal ? { signal } : undefined));
}
export function saveDependencyDecision(scope: DependencyScope, change: DependencyChange) {
  return apiMessagePut(endpoint, { ...scope, ...change });
}

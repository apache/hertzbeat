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

const endpoint = '/api/entities/services/observations/assignment';
const mode = z.enum(['automatic', 'assigned', 'detached']);
const state = z.object({
  mode: mode.or(z.literal('missing')),
  entityId: z.number().int().positive().safe().nullish(),
  revision: z.number().int().nonnegative().nullish()
});
export type AssignmentMode = z.infer<typeof mode>;
export type AssignmentScope = {
  serviceName: string;
  serviceNamespace?: string | null | undefined;
  environment?: string | null | undefined;
  start: number;
  end: number;
};

export async function readAssignment(scope: AssignmentScope, signal: AbortSignal) {
  const params = new URLSearchParams({
    serviceName: scope.serviceName,
    start: String(scope.start),
    end: String(scope.end)
  });
  if (scope.serviceNamespace) params.set('serviceNamespace', scope.serviceNamespace);
  if (scope.environment) params.set('environment', scope.environment);
  return state.parse(await apiMessageGet(`${endpoint}?${params}`, { signal }));
}

export async function writeAssignment(scope: AssignmentScope, value: z.infer<typeof state> & { mode: AssignmentMode }) {
  return state.parse(await apiMessagePut(endpoint, { ...scope, ...value }));
}

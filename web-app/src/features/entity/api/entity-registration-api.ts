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

import { apiMessagePost } from '@/core/http/api-message';
import type { RegistrationEntry, RegistrationResult, RegistrationScope } from '../model/entity-registration-model';

const endpoint = '/api/entities/services/observations/register';
const id = z.coerce.number().int().positive().safe();
const service = z.object({
  serviceName: z.string().min(1),
  serviceNamespace: z.string().nullish(),
  environment: z.string().nullish()
});
const entry = z.object({
  service,
  status: z.enum(['new', 'registered', 'conflict', 'ignored']),
  entityId: id.nullish(),
  monitors: z.array(z.object({ id, name: z.string() })),
  monitorConflicts: z.number().int().nonnegative()
});
const result = z.object({
  service,
  status: z.enum(['created', 'registered', 'missing', 'conflict', 'unavailable']),
  entityId: id.nullish()
});

export type { RegistrationEntry, RegistrationScope } from '../model/entity-registration-model';

export async function previewRegistration(scope: RegistrationScope, signal: AbortSignal) {
  return entry.array().parse(await apiMessagePost(endpoint + '/preview', scope, { signal })) as RegistrationEntry[];
}

export async function applyRegistration(scope: RegistrationScope, entries: RegistrationEntry[]) {
  const selections = entries.map(row => ({
    service: row.service,
    entityId: row.entityId,
    monitorIds: row.monitors.map(monitor => monitor.id)
  }));
  return result
    .array()
    .parse(
      await apiMessagePost(endpoint + '/apply', { start: scope.start, end: scope.end, selections })
    ) as RegistrationResult[];
}

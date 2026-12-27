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
import { serviceResourcePage } from '@/shared/service-catalog/service-resource-api';
import type { DependencyBatch, ResourceRequest } from '../model/dependency-trend';

const bucket = z.object({
  row: z.number().int().nonnegative(),
  start: z.number().int(),
  requests: z.number().int().nonnegative(),
  errors: z.number().int().nonnegative()
});

export async function loadDependencyTrends(batch: DependencyBatch, signal: AbortSignal) {
  const data = await apiMessagePost('/api/entities/services/observations/dependency-trends', batch, { signal });
  return z
    .array(bucket)
    .max(batch.calls.length * 25)
    .refine(rows =>
      rows.every(
        b => b.row < batch.calls.length && b.start >= batch.start && b.start <= batch.end && b.errors <= b.requests
      )
    )
    .parse(data);
}

export async function loadDependencyResources(request: ResourceRequest, signal: AbortSignal) {
  return serviceResourcePage.parse(
    await apiMessagePost('/api/entities/services/observations/dependency-resources', request, { signal })
  );
}

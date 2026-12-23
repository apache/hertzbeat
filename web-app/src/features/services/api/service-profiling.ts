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
import { ApiMessageError, apiMessageGet } from '@/core/http/api-message';
import type {
  ServiceProfileGraph,
  ServiceProfileInventory,
  ServiceRetainedProfileSeries
} from '../model/service-profiling';

const endpoint = '/api/entities/services/observations/profiling';
const profileType = z.object({ id: z.string(), sample: z.string(), unit: z.string() });
const profileInventory = z.object({ configured: z.boolean(), types: z.array(profileType).max(256) });
const weight = z.number().finite().nonnegative();
const frame = z
  .object({
    name: z.string().min(1).max(4096),
    depth: z.number().int().min(0).max(255),
    start: weight,
    total: weight.positive(),
    self: weight
  })
  .refine(value => value.self <= value.total);
const profileGraph = z.object({ total: weight, frames: z.array(frame).max(4096) });
const retainedSeries = z.object({
  points: z.array(z.object({ timestamp: z.number().int().nonnegative(), value: weight })).max(120)
});

export async function loadProfileInventory(scope: string, signal: AbortSignal): Promise<ServiceProfileInventory> {
  try {
    return profileInventory.parse(await apiMessageGet(endpoint + '?' + scope, { signal }));
  } catch (error) {
    if (error instanceof ApiMessageError && error.status === 404) return { configured: false, types: [] };
    throw error;
  }
}

export async function loadProfileGraph(scope: string, type: string, signal: AbortSignal): Promise<ServiceProfileGraph> {
  const params = new URLSearchParams(scope);
  params.set('type', type);
  return profileGraph.parse(await apiMessageGet(endpoint + '/stacks?' + params.toString(), { signal }));
}

export async function loadRetainedProfileSeries(
  scope: string,
  type: string,
  signal: AbortSignal
): Promise<ServiceRetainedProfileSeries> {
  const params = new URLSearchParams(scope);
  params.set('type', type);
  return retainedSeries.parse(await apiMessageGet(endpoint + '/retained-series?' + params.toString(), { signal }));
}

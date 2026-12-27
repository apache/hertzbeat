/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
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
import type { ServiceVersionComparison, VersionPair } from '../model/service-version-comparison';

const count = z.number().int().nonnegative().safe();
const version = z.string().min(1).max(128);
const requests = z.object({ version, requests: count.positive(), errors: count });
const latency = requests.extend({ latencyP95Ms: z.number().nonnegative().nullable() });
const comparisonSchema = z.object({
  totals: z.array(latency).max(2),
  traffic: z.array(requests.extend({ start: count })).max(50),
  endpoints: z.array(latency.extend({ name: z.string() })).max(40),
  errorTypes: z
    .array(
      z.object({
        version,
        name: z.string(),
        requests: count.positive(),
        traceId: z.string().min(1),
        spanId: z.string().min(1),
        seenAt: count
      })
    )
    .max(40),
  endpointTotal: count,
  errorTypeTotal: count
});

export async function loadServiceVersionComparison(
  scope: string,
  pair: VersionPair,
  signal: AbortSignal
): Promise<ServiceVersionComparison> {
  const params = new URLSearchParams(scope);
  const from = Number(params.get('start'));
  const to = Number(params.get('end'));
  params.set('baselineVersion', pair.baseline);
  params.set('comparisonVersion', pair.comparison);
  const data = await apiMessageGet(`/api/entities/services/observations/context/comparison?${params}`, { signal });
  return comparisonSchema
    .refine(result => {
      const measured = [...result.totals, ...result.traffic, ...result.endpoints];
      return (
        measured.every(row => row.errors <= row.requests) &&
        [...measured, ...result.errorTypes].every(
          row => row.version === pair.baseline || row.version === pair.comparison
        ) &&
        result.traffic.every(row => row.start >= from && row.start <= to) &&
        result.errorTypes.every(row => row.seenAt >= from && row.seenAt <= to)
      );
    })
    .parse(data);
}

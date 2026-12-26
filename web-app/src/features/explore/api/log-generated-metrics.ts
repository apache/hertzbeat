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

import type { GeneratedLogMetric } from '../model/log-generated-metric';

const endpoint = '/api/logs/generated-metrics';
const metric = z.object({
  name: z.string(),
  query: z.string(),
  measure: z.string().nullable().default(null),
  groups: z.array(z.string()),
  percentiles: z.boolean(),
  enabled: z.boolean()
}) satisfies z.ZodType<GeneratedLogMetric>;
const policy = z.object({ revision: z.number().int().nonnegative(), rules: z.array(metric) });
export type { GeneratedLogMetric } from '../model/log-generated-metric';
export type LogMetricChange = { revision: number; rule: GeneratedLogMetric; editing: string | null };

export async function readLogMetrics(signal: AbortSignal) {
  return policy.parse(await apiMessageGet(endpoint, { signal }));
}

export async function saveLogMetric(change: LogMetricChange) {
  return policy.parse(await apiMessagePut(endpoint, change));
}

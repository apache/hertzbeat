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
import type { ExactTimeWindow } from '@/shared/query-context';
import type { MetricExploreQuery } from '../model/explore-query';
import { ExploreSignalContractError } from '../model/explore-signal-contract';
import { buildSignalApiPath } from './explore-signal-paths';

const nanos = z.string().regex(/^[1-9][0-9]{0,18}$/u);
const traceId = z
  .string()
  .regex(/^(?!0+$)[0-9a-f]{32}$/u)
  .nullable();
const spanId = z
  .string()
  .regex(/^(?!0+$)[0-9a-f]{16}$/u)
  .nullable();
const payload = z.object({
  status: z.literal('available'),
  start: z.number().int(),
  end: z.number().int(),
  truncated: z.boolean(),
  exemplars: z
    .array(
      z.object({
        sampleTimeUnixNano: nanos,
        timeUnixNano: nanos,
        value: z.string().regex(/^(?:-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|NaN|-?Infinity)$/u),
        unit: z.string(),
        labels: z.record(z.string(), z.string()),
        labelsTruncated: z.boolean().optional(),
        traceId,
        spanId
      })
    )
    .max(100)
});

export function metricExemplarsApiPath(query: MetricExploreQuery, window: ExactTimeWindow) {
  // Keep the authored investigation scope. A source can contribute just one instant to a calendar comparison.
  const [path, search] = buildSignalApiPath(query).split('?');
  const params = new URLSearchParams(search);
  params.set('start', String(window.from));
  params.set('end', String(window.to));
  params.set('evidence', 'exemplars');
  return path + '?' + params.toString();
}

export async function loadMetricExemplars(path: string, window: ExactTimeWindow, signal: AbortSignal) {
  const result = payload.safeParse(await apiMessageGet(path, { signal }));
  if (!result.success || result.data.start !== window.from || result.data.end !== window.to)
    throw new ExploreSignalContractError();
  const first = BigInt(window.from) * 1_000_000n,
    last = BigInt(window.to) * 1_000_000n;
  if (
    result.data.exemplars.some(row => BigInt(row.sampleTimeUnixNano) < first || BigInt(row.sampleTimeUnixNano) > last)
  )
    throw new ExploreSignalContractError();
  return result.data;
}

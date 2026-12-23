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
import type { ExactTimeWindow } from '@/shared/query-context';
import { traceIdSchema, traceSpanIdSchema } from '@/shared/trace-evidence';

const count = z.number().int().nonnegative().safe();
const population = z
  .object({
    requests: count.positive(),
    errors: count,
    meanLatencyMs: z.number().finite().nonnegative().nullable()
  })
  .refine(group => group.errors <= group.requests);

const finding = z.object({
  kind: z.enum(['ERROR_RATE', 'LATENCY']),
  dimension: z.string().min(1),
  value: z.string().min(1),
  cohort: population,
  comparison: population,
  traceId: traceIdSchema,
  spanId: traceSpanIdSchema,
  seenAt: count,
  deployment: z.object({ time: count, version: z.string().nullable(), logUid: z.string().nullable() }).nullish()
});

const insights = z.object({
  start: count,
  end: count,
  requests: count,
  comparableGroups: count,
  totalFindings: count,
  findings: z.array(finding)
});

export type ServiceInsight = z.output<typeof finding>;
export type ServiceInsights = z.output<typeof insights>;

export function parseServiceInsights(input: unknown, window: ExactTimeWindow): ServiceInsights {
  return insights
    .refine(
      result =>
        result.start === window.from &&
        result.end === window.to &&
        result.totalFindings >= result.findings.length &&
        result.findings.every(
          row =>
            row.seenAt >= window.from &&
            row.seenAt <= window.to &&
            row.cohort.requests + row.comparison.requests === result.requests
        )
    )
    .parse(input);
}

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

const count = z.number().int().nonnegative();
// Aggregated nanoseconds can fill a Java long. The UI rounds durations and weight shares for display.
const nanoseconds = z
  .number()
  .nonnegative()
  .max(2 ** 63)
  .refine(Number.isInteger);
const coverage = z.enum(['UNCONFIGURED', 'NO_DATA', 'UNSUPPORTED', 'LOW_SUPPORT', 'PARTIAL', 'MEASURED']);
const measurement = z
  .object({ weightNs: nanoseconds, totalNs: nanoseconds.positive(), samples: count, totalSamples: count.positive() })
  .refine(value => value.weightNs <= value.totalNs && value.samples <= value.totalSamples);

const evidence = {
  frame: z
    .string()
    .max(4096)
    .refine(name => name.trim().length > 0),
  current: measurement.refine(value => value.weightNs > 0 && value.samples > 0),
  baseline: measurement.nullable()
};
const finding = z.discriminatedUnion('profileType', [
  z.object({
    ...evidence,
    kind: z.enum(['REGEX_COMPILATION', 'GARBAGE_COLLECTION']),
    profileType: z.literal('process_cpu:cpu:nanoseconds:cpu:nanoseconds')
  }),
  z.object({
    ...evidence,
    kind: z.literal('LOCK_CONTENTION'),
    profileType: z.literal('mutex:delay:nanoseconds:contentions:count')
  })
]);

const insights = z.object({
  start: count,
  end: count,
  coverage: z.object({ cpu: coverage, mutex: coverage }),
  findings: z.array(finding).max(3)
});

export type ServiceProfileInsights = z.output<typeof insights>;

export function parseServiceProfileInsights(input: unknown, window: ExactTimeWindow): ServiceProfileInsights {
  return insights
    .refine(data => data.start === window.from && data.end === window.to && data.start < data.end)
    .refine(data => new Set(data.findings.map(row => row.kind)).size === data.findings.length)
    .refine(data =>
      data.findings.every(row => {
        const state = row.kind === 'LOCK_CONTENTION' ? data.coverage.mutex : data.coverage.cpu;
        return state === 'MEASURED' || state === 'PARTIAL';
      })
    )
    .parse(input);
}

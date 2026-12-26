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

export const logMonitorComparators = ['>', '>=', '<', '<=', '==', '!='] as const;
export const LOG_MONITOR_EXPRESSION_LIMIT = 8192;
const condition = z
  .object({
    version: z.literal(1),
    input: z.record(z.string(), z.string()),
    windowMs: z.number().int().positive().max(86_400_000),
    measure: z.object({ function: z.string(), field: z.string() }).strict().optional(),
    comparator: z.enum(logMonitorComparators),
    threshold: z.number().finite()
  })
  .strict();
const issueCondition = condition.omit({ measure: true }).extend({
  version: z.literal(2),
  issueState: z.enum(['new', 'active']),
  issueMeasure: z.enum(['occurrences', 'users', 'sessions']),
  comparator: z.literal('>'),
  threshold: z.number().int().nonnegative().max(2147483647),
  release: z.string().max(256).optional(),
  filter: z.string().max(256).optional()
});
export type IssueMonitorCondition = z.infer<typeof issueCondition>;
export type LogMonitorCondition = z.infer<typeof condition>;

const draft = z
  .object({
    condition: z.discriminatedUnion('version', [condition, issueCondition]),
    end: z.number().int().positive().safe(),
    observed: z.number().finite().nullable(),
    returnTo: z
      .string()
      .refine(path => path.startsWith('/explore?') && new URLSearchParams(path.slice(9)).get('signal') === 'logs')
  })
  .refine(
    value =>
      value.end > value.condition.windowMs && JSON.stringify(value.condition).length <= LOG_MONITOR_EXPRESSION_LIMIT
  );
export type LogMonitorDraft = z.infer<typeof draft>;

export function readLogMonitorDraft(state: unknown) {
  const result = z.object({ logMonitor: draft }).safeParse(state);
  return result.success ? result.data.logMonitor : undefined;
}

export function readLogMonitorCondition(expr: string) {
  try {
    return z
      .discriminatedUnion('version', [
        condition.extend({ threshold: condition.shape.threshold.nullable() }),
        issueCondition.extend({ threshold: issueCondition.shape.threshold.nullable() })
      ])
      .parse(JSON.parse(expr));
  } catch {
    return undefined;
  }
}

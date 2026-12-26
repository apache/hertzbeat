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

import isEqual from 'lodash/isEqual';
import { z } from 'zod';
import { logRowSchema } from './explore-log-schema';
import { readFindingQuery, type LogFindingCell } from '../model/log-finding';

// A projection that drops stored evidence cannot be used to edit or transfer that finding.
const findingRecord = z.unknown().transform((raw, ctx) => {
  const parsed = logRowSchema.safeParse(raw);
  if (parsed.success && parsed.data.logRecordUid !== null && isEqual(parsed.data, raw)) return parsed.data;
  ctx.addIssue({ code: 'custom', message: 'Unsupported finding record' });
  return z.NEVER;
});

export const logFindingSchema: z.ZodType<LogFindingCell> = z
  .object({
    kind: z.literal('log'),
    title: z.string().trim().min(1).max(120),
    query: z.unknown().transform((raw, ctx) => {
      const fixed = readFindingQuery(raw);
      if (fixed) return fixed;
      ctx.addIssue({ code: 'custom', message: 'Invalid historical log query' });
      return z.NEVER;
    }),
    record: findingRecord.optional(),
    excerpt: z.string().min(1).optional(),
    note: z.string().max(8000).optional()
  })
  .strict()
  .refine(cell => !cell.excerpt || !!cell.record);

export const logFindingSnapshotSchema = z
  .string()
  .min(1)
  .max(65533)
  .transform((snapshot, ctx) => {
    try {
      const raw: unknown = JSON.parse(snapshot);
      const cell = logFindingSchema.safeParse(raw);
      if (cell.success) return { ...cell.data, snapshot };
    } catch {
      // A source read must contain one complete JSON cell.
    }
    ctx.addIssue({ code: 'custom', message: 'Unsupported finding snapshot' });
    return z.NEVER;
  });

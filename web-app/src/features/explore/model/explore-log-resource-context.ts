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

const target = z.object({ id: z.string().regex(/^[1-9]\d{0,18}$/u), name: z.string().min(1) });
const activity = z.object({
  traceId: z.string().regex(/^(?!0{32})[0-9a-f]{32}$/u),
  spanId: z.string().regex(/^(?!0{16})[0-9a-f]{16}$/u),
  name: z.string().nullish(),
  service: z.string().nullish(),
  timeUnixNano: z.string().regex(/^[1-9]\d{0,18}$/u)
});
const resources = z.object({
  workspaceId: z.string(),
  logRecordUid: z.string(),
  window: z.object({ start: z.number().int(), end: z.number().int() }),
  host: target.nullish(),
  container: target.nullish(),
  browserSession: z
    .object({
      id: z.string().min(1).max(256),
      activities: z.array(activity).min(1).max(50),
      truncated: z.boolean()
    })
    .nullish(),
  catalogUnavailable: z.boolean(),
  sessionUnavailable: z.boolean()
});

export type LogResourceContext = z.infer<typeof resources>;

export function parseLogResourceContext(
  value: unknown,
  workspace: string,
  uid: string,
  window: ExactTimeWindow
): LogResourceContext {
  const result = resources.parse(value);
  if (
    result.workspaceId !== workspace ||
    result.logRecordUid !== uid ||
    result.window.start !== window.from ||
    result.window.end !== window.to
  ) {
    throw new Error('Log resource context does not match the requested scope');
  }
  const seen = new Set<string>();
  for (const item of result.browserSession?.activities ?? []) {
    const ms = Number(BigInt(item.timeUnixNano) / 1_000_000n);
    const key = item.traceId + item.spanId;
    if (ms < window.from || ms >= window.to || seen.has(key)) throw new Error('Invalid session activity');
    seen.add(key);
  }
  return result;
}

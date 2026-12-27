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

const integer = z.number().int().nonnegative().safe();
const time = integer.max(8_640_000_000_000_000);
const source = z.object({ archive: z.string(), query: z.string(), start: time, end: time });
export const scanEstimate = z.object({ objects: integer, compressedBytes: integer });
const summary = z.object({
  workspace: z.string(),
  id: z.uuid(),
  source,
  createdAt: time,
  expiresAt: time,
  name: z.string().nullable(),
  days: integer.nullable(),
  scan: scanEstimate,
  matches: integer
});
const match = z.object({
  objectKey: z.string(),
  uid: z.string(),
  timeNs: z.string().regex(/^\d+$/),
  observedNs: z.string().regex(/^\d+$/),
  service: z.string(),
  severity: z.string(),
  snapshot: z.string()
});
export const searchView = z.object({ info: summary, records: z.array(match) });
export const historyPage = z.object({ workspace: z.string(), items: z.array(summary), more: z.boolean() });
export type ArchiveQuery = z.infer<typeof source>;
export type ArchiveView = z.infer<typeof searchView>;
export type ArchiveSummary = z.infer<typeof summary>;

export function sameQuery(left: ArchiveQuery, right: ArchiveQuery) {
  return (
    left.archive === right.archive && left.query === right.query && left.start === right.start && left.end === right.end
  );
}

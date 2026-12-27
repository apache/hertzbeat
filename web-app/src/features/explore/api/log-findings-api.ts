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
import { apiMessageDelete, apiMessageGet, apiMessagePut } from '@/core/http/api-message';
import type { CapturedFinding, ListedLogFinding, PersonalLogFinding } from '../model/log-finding';
import { logFindingSchema } from './log-finding-schema';

const base = '/api/log-findings';
const keySchema = z.string().uuid();
const identity = z.object({ key: keySchema, revision: z.number().int().nonnegative().safe() }).strict();
const entry = identity.extend({ cell: logFindingSchema });
const recoveryLabel = z.object({ title: z.string().trim().min(1).max(120) });
const listedEntry = identity.extend({ cell: z.unknown() }).transform(({ key, revision, cell }): ListedLogFinding => {
  const parsed = logFindingSchema.safeParse(cell);
  if (parsed.success) return { key, revision, cell: parsed.data };
  const label = recoveryLabel.safeParse(cell);
  return { key, revision, cell: null, title: label.success ? label.data.title : key };
});
const pageSchema = z.object({ items: z.array(listedEntry).max(25), hasNext: z.boolean() }).strict();
export function listLogFindings(page: number, signal: AbortSignal) {
  return apiMessageGet(base + '?page=' + page, { signal }).then(raw => pageSchema.parse(raw));
}

export async function saveLogFinding({
  key,
  revision,
  cell
}: {
  key: string;
  revision: number | null;
  cell: CapturedFinding;
}) {
  const snapshot = 'snapshot' in cell ? cell.snapshot : undefined;
  if (snapshot !== undefined && revision !== null) throw new Error('Snapshot import requires a new finding');
  const expected = logFindingSchema.parse(snapshot === undefined ? cell : JSON.parse(snapshot));
  const write =
    revision === null
      ? { revision, cell: snapshot === undefined ? expected : { kind: 'logSnapshot', snapshot } }
      : { revision, annotation: { title: expected.title, note: expected.note } };
  const result = entry.parse(await apiMessagePut(base + '/' + keySchema.parse(key), write));
  if (
    result.key !== key ||
    result.revision !== (revision ?? -1) + 1 ||
    !isEqual(result.cell, JSON.parse(JSON.stringify(expected)))
  )
    throw new Error('Finding save response mismatch');
  return result;
}

export function removeLogFinding({ key, revision }: Pick<PersonalLogFinding, 'key' | 'revision'>) {
  return apiMessageDelete(base + '/' + keySchema.parse(key) + '?revision=' + revision);
}

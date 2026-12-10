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
import type { RecordingSource } from '../model/recording-tab';
import { workspaceContextValid } from '../model/workspace-authoring';

/** Public IDs are recovery hints only; opening still uses the authenticated recording API. */
export function readRecordingSources(key: string): RecordingSource[] {
  const values: (RecordingSource & { updatedAt: number })[] = [];
  try {
    for (let index = 0; index < localStorage.length; index++) {
      const entry = localStorage.key(index);
      if (!entry?.startsWith(`${key}:retained:`)) continue;
      const raw = localStorage.getItem(entry);
      if (!raw) continue;
      try {
        const value: unknown = JSON.parse(raw);
        if (valid(value) && entry === `${key}:retained:${value.id}`) values.push(value);
      } catch {
        /* An invalid hint never removes another retained source. */
      }
    }
  } catch {
    // A hint cannot grant access or discard a server-side draft.
  }
  return values.sort((a, b) => b.updatedAt - a.updatedAt).map(({ id, runId }) => ({ id, runId }));
}
export function rememberRecordingSource(key: string, id: string, runId: string) {
  const value = { id, runId, updatedAt: Date.now() };
  if (!valid(value)) throw new Error('inspection.recorder.storageFailed');
  try {
    // Independent keys preserve other source documents rather than overwriting a shared list.
    localStorage.setItem(`${key}:retained:${id}`, JSON.stringify(value));
    localStorage.setItem(key, id);
  } catch {
    throw new Error('inspection.recorder.storageFailed');
  }
  return readRecordingSources(key);
}
function valid(value: unknown): value is RecordingSource & { updatedAt: number } {
  if (!value || typeof value !== 'object') return false;
  return (
    'id' in value &&
    validId(value.id) &&
    'runId' in value &&
    validId(value.runId) &&
    'updatedAt' in value &&
    typeof value.updatedAt === 'number' &&
    Number.isFinite(value.updatedAt)
  );
}
function validId(value: unknown): value is string {
  return typeof value === 'string' && value !== 'new' && workspaceContextValid(value);
}

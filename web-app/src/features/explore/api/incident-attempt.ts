/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import { sha256 } from 'js-sha256';
import { z } from 'zod';
import { canonicalIncidentJson, incidentKey } from '../model/metric-incident';

const storageKey = 'hb.pendingMetricIncidents';
const pendingKeys = z.record(z.string().regex(/^[a-f0-9]{64}$/), incidentKey);
let memory: Record<string, string> = {};
let storageAvailable = true;

function entries(): Record<string, string> {
  if (!storageAvailable) return memory;
  try {
    const parsed = pendingKeys.safeParse(JSON.parse(sessionStorage.getItem(storageKey) ?? '{}'));
    return parsed.success ? parsed.data : {};
  } catch {
    return memory;
  }
}

function keep(value: Record<string, string>) {
  memory = value;
  if (!storageAvailable) return;
  try {
    if (Object.keys(value).length) sessionStorage.setItem(storageKey, JSON.stringify(value));
    else sessionStorage.removeItem(storageKey);
  } catch {
    storageAvailable = false;
  }
}

// Only request digests and UUIDs survive a reload. The incident and measurements live in the workspace database.
export function incidentAttempt(identity: string, workspace: string, body: unknown, suggestedKey: string) {
  const canonical = canonicalIncidentJson([identity, workspace, body]);
  const digest = sha256(canonical);
  const current = entries();
  const key = current[digest] ?? incidentKey.parse(suggestedKey);
  keep({ ...current, [digest]: key });
  return {
    key,
    settled: () => {
      const next = entries();
      if (next[digest] === key) delete next[digest];
      keep(next);
    }
  };
}

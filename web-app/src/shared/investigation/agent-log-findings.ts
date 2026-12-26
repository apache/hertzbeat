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

const finding = z.object({ title: z.string().min(1).max(120), snapshot: z.string().min(1).max(65533) });
export type AgentLogFinding = z.infer<typeof finding>;
const handoff = z.object({
  workspace: z.string().min(1),
  reader: z.string().min(1),
  items: z.array(finding).min(1).max(24)
});

const locationState = z.object({ logFindings: handoff });
const snapshotHeader = z.object({ kind: z.literal('log'), title: z.string().trim() });

export function readAgentLogFindings(
  state: unknown,
  workspace: string | null | undefined,
  reader: string | null | undefined
) {
  if (!workspace || !reader) return undefined;
  const parsed = locationState.safeParse(state);
  if (!parsed.success) return undefined;
  const entry = parsed.data.logFindings;
  if (entry.workspace !== workspace || entry.reader !== reader) return undefined;
  try {
    return entry.items.every(item => snapshotHeader.parse(JSON.parse(item.snapshot)).title === item.title.trim())
      ? entry.items
      : undefined;
  } catch {
    return undefined;
  }
}

export function messageWithLogFindings(message: string, items?: readonly AgentLogFinding[]) {
  if (!items?.length) return message;
  return message + '\n\n{"logFindings":[' + items.map(item => item.snapshot).join(',') + ']}';
}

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
import type { TrajectoryEntry } from './workflow-trajectory-contract';
import { invocationGroups } from './invocation-groups';

export const traceLanes = ['flow', 'inspection', 'delivery'] as const;
export function traceLane(entry: TrajectoryEntry): (typeof traceLanes)[number] {
  if (
    ['inspection', 'browserOpen', 'browserLogin', 'browserReady', 'browserCheck', 'language', 'readCheck'].includes(
      entry.action
    )
  )
    return 'inspection';
  return entry.action === 'control' ? 'flow' : 'delivery';
}
export function traceGroups(entries: TrajectoryEntry[]) {
  if (entries.some(entry => entry.invocationId)) return invocationGroups(entries);
  const groups: ReturnType<typeof invocationGroups> = [];
  for (const entry of entries) {
    let group = groups.at(-1);
    if (group?.reference !== entry.workflowRef) {
      group = { id: entry.nodeRunId, reference: entry.workflowRef, entries: [], depth: 0, index: 0 };
      groups.push(group);
    }
    group.entries.push(entry);
  }
  return groups;
}
export function traceModelRequests(entries: TrajectoryEntry[]): number | undefined {
  const modelEntries = entries.filter(entry =>
    ['inspection', 'browserLogin', 'browserCheck', 'language'].includes(entry.action)
  );
  if (!modelEntries.length || modelEntries.some(entry => entry.modelRequestsUsed == null)) return undefined;
  return modelEntries.reduce((sum, entry) => sum + entry.modelRequestsUsed!, 0);
}

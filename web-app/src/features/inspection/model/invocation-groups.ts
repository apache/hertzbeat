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

export type InvocationGroup = {
  id: string;
  reference: string;
  parentId?: string | undefined;
  invocationId?: string | undefined;
  index: number;
  depth: number;
  entries: TrajectoryEntry[];
};

export function invocationGroups(entries: TrajectoryEntry[]): InvocationGroup[] {
  const groups = new Map<string, InvocationGroup>();
  const counts = new Map<string, number>();
  let legacy: InvocationGroup | undefined;
  for (const entry of entries) {
    const previous = entry.invocationId ? groups.get(entry.invocationId) : legacy;
    let group = previous?.reference === entry.workflowRef ? previous : undefined;
    if (!group) {
      const index = (counts.get(entry.workflowRef) ?? 0) + 1;
      counts.set(entry.workflowRef, index);
      group = {
        id: entry.invocationId ?? `legacy:${entry.nodeRunId}`,
        reference: entry.workflowRef,
        invocationId: entry.invocationId,
        parentId: entry.parentInvocationId || undefined,
        index,
        depth: 0,
        entries: []
      };
      groups.set(group.id, group);
    }
    group.entries.push(entry);
    legacy = entry.invocationId ? undefined : group;
  }
  return orderGroups(groups);
}

function orderGroups(groups: Map<string, InvocationGroup>) {
  const ordered: InvocationGroup[] = [];
  const visited = new Set<string>();
  const append = (group: InvocationGroup, depth: number) => {
    if (visited.has(group.id)) return;
    visited.add(group.id);
    ordered.push({ ...group, depth: Math.min(depth, 8) });
    for (const child of groups.values()) if (child.parentId === group.id) append(child, depth + 1);
  };
  for (const group of groups.values()) if (!group.parentId || !groups.has(group.parentId)) append(group, 0);
  for (const group of groups.values()) append(group, 0);
  return ordered;
}

export function isInvocationLifecycle(entry: TrajectoryEntry) {
  return Boolean(
    entry.invocationId && entry.action === 'control' && entry.nodeRunId === `invocation-${entry.invocationId}`
  );
}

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
type Node = { id: string; data: Record<string, unknown> };
type Edge = { source: string; target: string };

/** Authenticated scopes must sign in before business readiness on every path. */
export function validateBrowserPhaseOrder(nodes: Node[], edges: Edge[]) {
  for (const action of ['browserOpen', 'browserLogin']) {
    if (nodes.filter(node => node.data.action === action).length > 1) invalid();
  }
  const byId = new Map(nodes.map(node => [node.id, node]));
  const requiresLogin = nodes.some(node => node.data.action === 'browserLogin');
  const queue: Array<{ id: string; state: number }> = [{ id: 'start', state: 0 }];
  const visited = new Set<string>();
  for (let cursor = 0; cursor < queue.length; cursor++) {
    const item = queue[cursor]!;
    const key = `${item.id}:${item.state}`;
    if (visited.has(key)) continue;
    visited.add(key);
    const node = byId.get(item.id);
    if (!node) invalid();
    const action = node.data.action;
    const state = transition(typeof action === 'string' ? action : '', item.state, requiresLogin);
    for (const edge of edges.filter(edge => edge.source === item.id)) queue.push({ id: edge.target, state });
  }
}

function transition(action: string, state: number, requiresLogin: boolean) {
  const open = Boolean(state & 1);
  const ready = Boolean(state & 4);
  if (action === 'browserOpen') {
    if (state !== 0) invalid();
    return 1;
  }
  if (action === 'browserLogin') {
    if (state !== 1) invalid();
    return 3;
  }
  if (action === 'browserReady') return readyState(state, requiresLogin);
  if (action === 'browserCheck' && (!open || !ready)) invalid();
  if (action === 'browserClose') {
    if (!open) invalid();
    return 8;
  }
  return state;
}

function readyState(state: number, requiresLogin: boolean) {
  if (!(state & 1) || (requiresLogin && !(state & 2))) invalid();
  return state | 4;
}

function invalid(): never {
  throw new Error('BROWSER_PHASE_ORDER_INVALID');
}

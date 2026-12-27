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

import { useState } from 'react';
import { useSession } from '@/core/auth/session-context';
import { MAX_LOG_COLUMN_WIDTH, MIN_LOG_COLUMN_WIDTH } from '../model/log-column';

type Layout = { order: string[]; widths: Record<string, number> };
const emptyLayout: Layout = { order: [], widths: {} };

export function orderedSignalColumns<K extends string>(columns: readonly K[], preference: readonly string[]): K[] {
  const available = new Set<string>(columns);
  const first = preference.filter(id => available.delete(id)) as K[];
  return [...first, ...columns.filter(id => available.has(id))];
}

function readLayout(key: string | undefined, allowed: readonly string[]): Layout | undefined {
  if (!key) return;
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw || raw.length > 16_384) return;
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object') return;
    const saved = value as { order?: unknown; widths?: Record<string, unknown> };
    const order: unknown[] = Array.isArray(saved.order) ? saved.order : [];
    const widths = allowed.flatMap(id => {
      const width = saved.widths?.[id];
      return typeof width === 'number' && Number.isFinite(width) ? [[id, boundWidth(width)] as const] : [];
    });
    return {
      order: [...new Set(order.filter((id): id is string => typeof id === 'string' && allowed.includes(id)))],
      widths: Object.fromEntries(widths)
    };
  } catch {
    return undefined;
  }
}

function boundWidth(width: number) {
  return Math.round(Math.min(MAX_LOG_COLUMN_WIDTH, Math.max(MIN_LOG_COLUMN_WIDTH, width)));
}

/** Only client-defined table and column identifiers are eligible for session storage. */
export function useSignalTableLayout(tableId: string | undefined, allowed: readonly string[]) {
  const { session } = useSession();
  const key =
    tableId && session?.authenticated && session.workspaceId && session.username
      ? 'hertzbeat.signal.layout.v1.' + JSON.stringify([session.workspaceId, session.username, tableId])
      : undefined;
  const scope = key ?? tableId;
  const load = () => ({ scope, layout: readLayout(key, allowed) ?? emptyLayout, unsaved: false });
  const [state, setState] = useState(load);
  if (scope !== state.scope) setState(load());

  function update(change: (layout: Layout) => Layout) {
    const stored = state.unsaved ? undefined : readLayout(key, allowed);
    const layout = change(stored ?? state.layout);
    let unsaved = false;
    if (key) {
      try {
        if (layout === emptyLayout) sessionStorage.removeItem(key);
        else sessionStorage.setItem(key, JSON.stringify(layout));
      } catch {
        // Keep subsequent edits based on the mounted layout if the stored copy is stale.
        unsaved = true;
      }
    }
    setState({ scope, layout, unsaved });
  }
  return {
    ...state.layout,
    resize: (id: string, width: number) => {
      if (allowed.includes(id) && Number.isFinite(width)) {
        update(layout => ({ ...layout, widths: { ...layout.widths, [id]: boundWidth(width) } }));
      }
    },
    reorder: (order: string[]) => {
      update(layout => ({ ...layout, order: orderedSignalColumns(allowed, order) }));
    },
    reset: () => update(() => emptyLayout)
  };
}

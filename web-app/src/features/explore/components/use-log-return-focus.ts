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

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type RefObject
} from 'react';
import type { ExploreLogPreferenceScope } from '../model/explore-log-display-preferences';
import { exploreInvestigationRoute } from '../model/explore-investigation-model';
import { buildExplorePath, normalizeExploreReturnTo, type ExploreQuery } from '../model/explore-model';
import type { LogRow } from '../model/explore-signal-contract';

type Rows = Pick<LogRow, 'logRecordUid' | 'traceId' | 'spanId'>[];
type Restore = (host: HTMLElement, rows: Rows) => void | (() => void);
export const LogReturnFocus = createContext<Restore | undefined>(undefined);

function logVisit(query: ExploreQuery, scope: string | undefined) {
  const route = exploreInvestigationRoute(query);
  const list = route.kind === 'inactive' && query.signal === 'logs' && !query.live;
  return {
    scope,
    route,
    path: list ? buildExplorePath(query) : undefined,
    back: normalizeExploreReturnTo(query.returnTo)
  };
}
type Visit = ReturnType<typeof logVisit>;
type Pending = {
  scope: string;
  path: string;
  record: Extract<Visit['route'], { kind: 'log' }>;
};

function nextReturn(current: Pending | undefined, previous: Visit | undefined, visit: Visit): Pending | undefined {
  const { scope, route, back } = visit;
  if (!scope || (previous && previous.scope !== scope)) return;
  // A direct, scoped detail link can also carry a valid return to its result list.
  if (route.kind === 'log' && back && (!previous || previous.path)) {
    return { scope, path: back, record: route };
  }
  return current && stillOnReturnPath(current, visit) ? current : undefined;
}

function stillOnReturnPath({ scope, path, record }: Pending, visit: Visit) {
  if (visit.scope !== scope) return false;
  if (visit.path === path) return true;
  if (visit.back !== path) return false;
  const { route } = visit;
  if (route.kind === 'trace') return route.traceId === record.traceId;
  return (
    route.kind === 'log' &&
    route.logRecordUid === record.logRecordUid &&
    route.traceId === record.traceId &&
    route.spanId === record.spanId
  );
}

export function useLogReturnFocus(query: ExploreQuery, actor: ExploreLogPreferenceScope | undefined) {
  const scope = actor && JSON.stringify([actor.workspaceId, actor.username, query.source ?? 'external']);
  const visit = useMemo(() => logVisit(query, scope), [query, scope]);
  const active = useRef<Visit>();
  const pending = useRef<Pending>();
  useLayoutEffect(() => {
    pending.current = nextReturn(pending.current, active.current, visit);
    active.current = visit;
  }, [visit]);
  useLayoutEffect(
    () => () => {
      active.current = undefined;
    },
    []
  );
  return useCallback<Restore>(
    (host, rows) => {
      const origin = pending.current;
      if (active.current !== visit || !origin || origin.path !== visit.path) return;
      const { logRecordUid, traceId, spanId } = origin.record;
      const index = rows.findIndex(
        row =>
          row.logRecordUid === logRecordUid &&
          (!traceId || row.traceId === traceId) &&
          (!spanId || row.spanId === spanId)
      );
      const restore = () => {
        if (active.current !== visit || pending.current !== origin) return true;
        if (index < 0 || document.activeElement !== document.body) {
          pending.current = undefined;
          return true;
        }
        const row = host.querySelector<HTMLElement>('[data-log-index="' + index + '"]');
        if (!row?.hasAttribute('tabindex')) return false;
        pending.current = undefined;
        row.focus();
        return true;
      };
      if (restore()) return;
      // A virtual list can mount its rows one render after the response arrives.
      const observer = new MutationObserver(() => {
        if (restore()) observer.disconnect();
      });
      observer.observe(host, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['tabindex', 'data-log-index']
      });
      return () => observer.disconnect();
    },
    [visit]
  );
}

export function useReturnedLogRow(host: RefObject<HTMLElement | null>, rows: Rows, current: boolean) {
  const restore = useContext(LogReturnFocus);
  useEffect(() => {
    if (restore && current && host.current) return restore(host.current, rows);
  }, [restore, current, host, rows]);
}

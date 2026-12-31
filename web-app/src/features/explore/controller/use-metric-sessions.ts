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

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSession } from '@/core/auth/session-context';
import type { ExactTimeWindow } from '@/shared/query-context';
import {
  readMetricSessions,
  recentFirst,
  recordMetricVisit,
  sessionEntry,
  type MetricSession
} from '../model/metric-session-history';
import type { MetricExploreQuery } from '../model/explore-query';
import { buildExplorePath } from '../model/explore-model';
import { savedQueryConditions } from '../model/explore-saved-query-model';

export function useMetricSessionOwner() {
  const { session } = useSession();
  return session?.authenticated && session.username && session.workspaceId
    ? JSON.stringify([session.workspaceId, session.username])
    : '';
}

export function useMetricSessions(
  owner: string,
  query: MetricExploreQuery,
  success: boolean,
  label?: string,
  { activeId, window: measured }: { activeId?: string | undefined; window?: ExactTimeWindow | undefined } = {}
) {
  const { sessions, update } = useMetricSessionStore(owner);
  const lastVisit = useRef<string>();
  const newSession = useRef<string>();
  const applied = useMemo(() => savedQueryConditions(query), [query]);
  const path = buildExplorePath(applied);
  const visit =
    applied.signal === 'metrics' && (applied.query || applied.metricPlan)
      ? JSON.stringify([path, activeId, label, measured?.from, measured?.to])
      : undefined;
  useEffect(() => {
    if (!visit) {
      lastVisit.current = undefined;
      newSession.current = activeId;
    }
    if (!success || !visit || lastVisit.current === visit || applied.signal !== 'metrics') return;
    lastVisit.current = visit;
    const create = newSession.current === activeId;
    newSession.current = undefined;
    update(previous => recordMetricVisit(previous, applied, { activeId, create, label, window: measured }));
  }, [activeId, applied, label, measured, success, update, visit]);

  function changeEntry(id: string, change: (entry: MetricSession) => MetricSession) {
    update(previous => previous.map(entry => (entry.id === id ? change(entry) : entry)));
  }
  function duplicate(id: string, name: string) {
    const copyId = crypto.randomUUID();
    const next = update(previous => {
      const source = previous.find(entry => entry.id === id);
      if (!source) return previous;
      const copy = {
        ...source,
        id: copyId,
        independent: true,
        alias: name.trim().slice(0, 255),
        lastUsed: Date.now(),
        pinned: false
      };
      return recentFirst(previous, copy, source.id);
    });
    const copy = next.find(entry => entry.id === copyId);
    if (copy) return sessionEntry(copy);
    return next.some(entry => entry.id === id) ? 'full' : undefined;
  }
  const entries = useMemo(() => sessions.map(sessionEntry), [sessions]);
  return {
    current: activeId ?? entries.find(entry => entry.path === path)?.id,
    entries,
    duplicate,
    remove: (id: string) => update(previous => previous.filter(entry => entry.id !== id)),
    togglePin: (id: string) => changeEntry(id, entry => ({ ...entry, pinned: !entry.pinned })),
    rename: (id: string, name: string) =>
      changeEntry(id, entry => ({ ...entry, alias: name.trim().slice(0, 255) || undefined }))
  };
}

function useMetricSessionStore(owner: string) {
  const key = 'hertzbeat.explore.metric-sessions.v1.' + owner;
  const [sessions, setSessions] = useState(() => (owner ? readMetricSessions(key) : []));
  const unsaved = useRef<MetricSession[]>();
  const update = useCallback(
    (change: (previous: MetricSession[]) => MetricSession[]) => {
      if (!owner) return [];
      const previous = unsaved.current ?? readMetricSessions(key);
      const next = change(previous);
      if (next !== previous) {
        try {
          localStorage.setItem(key, JSON.stringify(next));
          unsaved.current = undefined;
        } catch {
          unsaved.current = next;
        }
      }
      setSessions(next);
      return next;
    },
    [key, owner]
  );
  useEffect(() => {
    if (!owner) return;
    const sync = (event: StorageEvent) => {
      if (event.storageArea === localStorage && (event.key === key || event.key === null) && !unsaved.current)
        setSessions(readMetricSessions(key));
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [key, owner]);

  return { sessions, update };
}

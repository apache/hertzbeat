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

import { createContext, useCallback, useContext, useEffect, useRef, type RefObject } from 'react';
import { buildExplorePath, normalizeExploreReturnTo, type ExploreQuery } from '../model/explore-model';
import type { LogRow } from '../model/explore-signal-contract';

type Rows = Pick<LogRow, 'logRecordUid'>[];
type Restore = (host: HTMLElement, rows: Rows) => void | (() => void);
export const LogReturnFocus = createContext<Restore | undefined>(undefined);

export function useLogReturnFocus(query: ExploreQuery) {
  const pending = useRef<{ uid: string; path: string } | null>(null);
  const uid = query.signal === 'logs' ? query.logRecordUid : undefined;
  const back = uid ? normalizeExploreReturnTo(query.returnTo) : undefined;
  const path = query.signal === 'logs' ? buildExplorePath(query) : undefined;
  useEffect(() => {
    if (uid && back) pending.current = { uid, path: back };
    else if (path !== pending.current?.path) pending.current = null;
  }, [uid, back, path]);
  return useCallback<Restore>(
    (host, rows) => {
      const origin = pending.current;
      if (!origin || origin.path !== path) return;
      pending.current = null;
      const index = rows.findIndex(row => row.logRecordUid === origin.uid);
      if (index < 0 || document.activeElement !== document.body) return;
      // Perses may mount its virtual rows after the response has arrived.
      const restore = () => {
        if (document.activeElement !== document.body) return true;
        const row = host.querySelector<HTMLElement>('[data-log-index="' + index + '"]');
        if (!row?.hasAttribute('tabindex')) return false;
        row.focus();
        return true;
      };
      if (restore()) return;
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
    [path]
  );
}

export function useReturnedLogRow(host: RefObject<HTMLElement | null>, rows: Rows, current: boolean) {
  const restore = useContext(LogReturnFocus);
  useEffect(() => {
    if (restore && current && host.current) return restore(host.current, rows);
  }, [restore, current, host, rows]);
}

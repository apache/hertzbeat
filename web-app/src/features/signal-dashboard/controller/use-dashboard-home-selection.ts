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

import { useEffect, useMemo } from 'react';
import { useNavigate, useSearchParams, useLocation } from 'react-router-dom';
import type { UiSession } from '@/core/auth/session-api';
import { readSignalDashboard } from '../model/signal-dashboard-record';
import { selectDashboardViewPath } from '../model/signal-dashboard-view-query';
import type { useSignalDashboardCatalog } from './use-signal-dashboard-catalog';

export function useDashboardHomeSelection(
  session: UiSession | undefined,
  catalog: ReturnType<typeof useSignalDashboardCatalog>,
  blocked: boolean
) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const storageKey = session?.authenticated
    ? 'hertzbeat.dashboard.last.' + JSON.stringify([session.username, session.workspaceId])
    : undefined;
  const ready = !!storageKey && !blocked && catalog.query.isSuccess && !catalog.query.isFetching;
  const state: unknown = useLocation().state;
  const directory =
    !!state && typeof state === 'object' && 'dashboardDirectory' in state && state.dashboardDirectory === true;
  const explicit = directory || params.has('dashboard');
  const { records, read } = catalog;
  const target = useMemo(() => {
    if (!ready || explicit) return undefined;
    const remembered = readLastDashboard(storageKey);
    const match = records.find(row => row.dashboardKey === remembered);
    if (match && readSignalDashboard(match).kind === 'document') return match.dashboardKey;
    return records.find(row => readSignalDashboard(row).kind === 'document')?.dashboardKey;
  }, [ready, explicit, records, storageKey]);
  useEffect(() => {
    if (target) void navigate(selectDashboardViewPath(params, target), { replace: true });
  }, [target, params, navigate]);
  useEffect(() => {
    if (ready && storageKey && read?.kind === 'document') {
      try {
        localStorage.setItem(storageKey, read.original.dashboardKey);
      } catch {
        // Browsing also works when the browser disables preference storage.
      }
    }
  }, [ready, storageKey, read]);
  return !!target;
}

function readLastDashboard(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

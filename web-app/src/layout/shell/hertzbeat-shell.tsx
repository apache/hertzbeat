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

import { useEffect, useState } from 'react';
import { useResourceParams } from '@refinedev/core';
import { Outlet, useLocation } from 'react-router-dom';

import { applicationRoutePaths } from '@/shared/navigation/app-paths';
import { signalDashboardPath } from '@/shared/navigation/signal-dashboard-paths';
import { ShellInvestigationProvider } from '@/shared/investigation';
import { QueryContextProvider } from '@/shared/query-context';
import { GlobalTimeProvider, RouteTimeProvider, hasExactTimeWindowFields, type TimeOwnership } from '@/shared/time';

import { ShellHeader } from './shell-header';
import { ShellNavigation } from './shell-navigation';
import { ShellQuickGraph } from './shell-quick-graph';
import { readShellResourceMeta, resolveShellTimePolicy } from './shell-navigation-model';
import styles from './hertzbeat-shell.module.css';

const NARROW_SHELL_QUERY = '(max-width: 768px)';

export function HertzBeatShell() {
  const { pathname } = useLocation();
  // Explore writes the whole query, including shared scope. A second replace can undo a return navigation.
  return (
    <QueryContextProvider canonicalize={pathname !== applicationRoutePaths.explore}>
      <GlobalTimeProvider>
        <RouteOwnedShell />
      </GlobalTimeProvider>
    </QueryContextProvider>
  );
}

function RouteOwnedShell() {
  const [manualCollapsed, setManualCollapsed] = useState(false);
  const location = useLocation();
  const narrowCollapsed = useNarrowNavigation();
  const collapsed = manualCollapsed || narrowCollapsed;
  const { action, resource } = useResourceParams();
  const entityEvidence =
    resource?.name === 'entities' &&
    action === 'show' &&
    hasExactTimeWindowFields(new URLSearchParams(location.search));
  const policy: TimeOwnership = entityEvidence
    ? 'route_owned'
    : resolveShellTimePolicy(readShellResourceMeta(resource?.meta?.shell), action);
  return (
    <RouteTimeProvider
      key={`${location.pathname}:${policy}`}
      policy={policy}
      canonicalizeInvalidExact={
        !entityEvidence &&
        location.pathname !== applicationRoutePaths.explore &&
        location.pathname !== applicationRoutePaths.services &&
        location.pathname !== signalDashboardPath
      }
    >
      <ShellInvestigationProvider>
        <ShellQuickGraph>
          <div className={`${styles.shell} ${collapsed ? styles.shellCollapsed : ''}`}>
            <ShellHeader />
            <div className={styles.shellBody}>
              <ShellNavigation
                collapsed={collapsed}
                collapseLocked={narrowCollapsed}
                onCollapsedChange={setManualCollapsed}
              />
              <main className={styles.content}>
                <Outlet />
              </main>
            </div>
          </div>
        </ShellQuickGraph>
      </ShellInvestigationProvider>
    </RouteTimeProvider>
  );
}

function useNarrowNavigation() {
  const [narrow, setNarrow] = useState(() => matchesNarrowViewport());
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia(NARROW_SHELL_QUERY);
    const update = () => setNarrow(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return narrow;
}

function matchesNarrowViewport() {
  return typeof window.matchMedia === 'function' && window.matchMedia(NARROW_SHELL_QUERY).matches;
}

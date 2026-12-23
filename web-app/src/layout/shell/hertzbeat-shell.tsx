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

import { readNavigationCollapsed, persistNavigationCollapsed } from '@/core/runtime-preferences';
import { applicationRoutePaths, entityRoutePaths } from '@/shared/navigation/app-paths';
import { fixedMapTime, hasLocalTimeControls } from './shell-time-ownership';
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
  // These routes own all search fields. A second replace can undo a detail or return navigation.
  const ownsSearch = pathname === applicationRoutePaths.explore || pathname === entityRoutePaths.list;
  return (
    <QueryContextProvider canonicalize={!ownsSearch}>
      <GlobalTimeProvider>
        <RouteOwnedShell />
      </GlobalTimeProvider>
    </QueryContextProvider>
  );
}

function RouteOwnedShell() {
  const [manualCollapsed, setManualCollapsed] = useState(readNavigationCollapsed);
  const changeCollapsed = (collapsed: boolean) => {
    setManualCollapsed(collapsed);
    persistNavigationCollapsed(collapsed);
  };
  const location = useLocation();
  const narrowCollapsed = useShellMedia(NARROW_SHELL_QUERY);
  const compactStatus = useShellMedia('(max-width: 1180px)');
  const collapsed = manualCollapsed || narrowCollapsed;
  const { action, resource } = useResourceParams();
  const entityEvidence =
    resource?.name === 'entities' &&
    action === 'show' &&
    hasExactTimeWindowFields(new URLSearchParams(location.search));
  const policy: TimeOwnership =
    entityEvidence || fixedMapTime(location.pathname, location.search)
      ? 'route_owned'
      : resolveShellTimePolicy(readShellResourceMeta(resource?.meta?.shell), action);
  return (
    <RouteTimeProvider
      key={`${location.pathname}:${policy}`}
      policy={policy}
      canonicalizeInvalidExact={!entityEvidence && !hasLocalTimeControls(location.pathname, location.search)}
    >
      <ShellInvestigationProvider>
        <ShellQuickGraph>
          <div className={`${styles.shell} ${collapsed ? styles.shellCollapsed : ''}`}>
            <ShellHeader narrow={compactStatus} />
            <div className={styles.shellBody}>
              <ShellNavigation
                collapsed={collapsed}
                collapseLocked={narrowCollapsed}
                onCollapsedChange={changeCollapsed}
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

function useShellMedia(query: string) {
  const [matches, setMatches] = useState(
    () => typeof window.matchMedia === 'function' && window.matchMedia(query).matches
  );
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [query]);
  return matches;
}

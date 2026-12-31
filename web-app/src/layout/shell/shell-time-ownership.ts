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

import { matchPath } from 'react-router-dom';
import { hasFixedServiceMapWindow } from '@/shared/navigation/service-map-history';
import { normalizeInvestigationTimeZone } from '@/shared/query-context';
import { applicationRoutePaths, entityRoutePaths } from '@/shared/navigation/app-paths';
import { signalDashboardPath } from '@/shared/navigation/signal-dashboard-paths';

export function exactWindowTimeZone(pathname: string, search: string) {
  const routedZone = matchPath(entityRoutePaths.detail, pathname)
    ? normalizeInvestigationTimeZone(new URLSearchParams(search).get('timeZone'))
    : undefined;
  return routedZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export function fixedMapTime(pathname: string, search: string) {
  return Boolean(
    matchPath(applicationRoutePaths.topology, pathname) && hasFixedServiceMapWindow(new URLSearchParams(search))
  );
}

// The same page that owns the exact URL window also renders its query controls.
export function hasLocalTimeControls(pathname: string, search = '') {
  if (fixedMapTime(pathname, search)) return true;
  return [applicationRoutePaths.explore, applicationRoutePaths.services, signalDashboardPath].some(path =>
    matchPath(path, pathname)
  );
}

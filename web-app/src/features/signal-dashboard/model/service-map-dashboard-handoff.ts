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

import { readServiceMapHandoffPath } from '@/features/topology/navigation';
import { dashboardGrids, parseHertzBeatDashboardDocument } from '@/platform/perses';
import type { ExactTimeWindow } from '@/shared/query-context';
import { blankDashboard, placeDashboardPanel } from './signal-dashboard-authoring';

export function readMapDashboardHandoff(title: string, timeWindow: ExactTimeWindow, returnTo: string) {
  const target = readServiceMapHandoffPath(returnTo);
  if (!target || target.window.from !== timeWindow.from || target.window.to !== timeWindow.to) return;
  try {
    const document = blankDashboard(crypto.randomUUID(), title);
    document.spec.timezone = target.timeZone;
    document.spec.panels.map = {
      kind: 'Panel',
      spec: { display: { name: title }, plugin: { kind: 'HertzBeatServiceMap', spec: target.scope }, queries: [] }
    };
    const items = dashboardGrids(document.spec.layouts)[0]!.items;
    items.push(placeDashboardPanel(items, 'map', 24, 9));
    return { document: parseHertzBeatDashboardDocument(document), timeWindow, returnTo };
  } catch {
    return;
  }
}

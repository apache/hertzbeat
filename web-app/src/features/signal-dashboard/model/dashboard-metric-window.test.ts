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

import { expect, it } from 'vitest';
import { buildExploreDashboardHandoff } from '@/features/explore/model/explore-dashboard-handoff';
import { parseSavedExploreQuery } from '@/features/explore/model/explore-saved-query-schema';
import { parseExploreQuery } from '@/features/explore/model/explore-url-model';
import { metricDayMs } from '@/shared/time/metric-calendar-range';
import { resolveDashboardPanelQuery, buildDashboardPanelExploreLink } from './dashboard-panel-query';
import { readDashboardPanelHandoff } from './signal-dashboard-handoff';
import { buildDashboardViewPath } from './signal-dashboard-view-query';

const timeZone = 'America/New_York';
const from = Date.UTC(2025, 0, 1);
const calendar = {
  refId: 'a',
  metric: 'test_water_level',
  rollupPlan: { mode: 'calendar', unit: 'week', alignment: 'tuesday', aggregation: 'sum', timeZone }
};
const ordinary = { refId: 'b', metric: 'test_water_level' };
const fixed = { ...calendar, rollupPlan: { mode: 'fixed', intervalSeconds: 600, aggregation: 'avg' } };

it.each([
  { queries: [calendar], maximum: 366 * metricDayMs },
  { queries: [fixed], maximum: 1199 * 600_000 },
  { queries: [calendar, ordinary], maximum: metricDayMs }
])(
  'applies the same maximum of $maximum to saved views and both directions of a dashboard handoff',
  ({ queries, maximum }) => {
    const metricPlan = JSON.stringify({ version: 1, queries, formulas: [] });
    const timeWindow = { from, to: from + maximum };
    const options = { timeWindow, timeZone, title: 'Water level', dashboardKey: 'water' };
    const query = {
      signal: 'metrics',
      timeRange: 'last-30m',
      start: from,
      end: timeWindow.to,
      timeZone,
      metricPlan
    } as const;
    expect(parseSavedExploreQuery(query)?.end).toBe(timeWindow.to);
    expect(parseSavedExploreQuery({ ...query, end: query.end + 1 })).toBeUndefined();
    const created = buildExploreDashboardHandoff(query, options);
    expect(created.state).toBe('ready');
    if (created.state !== 'ready') throw new Error('Missing metric source');
    const incoming = readDashboardPanelHandoff(created.handoff);
    expect(incoming?.timeWindow).toEqual(timeWindow);
    if (!incoming) throw new Error('Missing panel');
    const panel = incoming.document.spec.panels.explore!;
    const resolved = resolveDashboardPanelQuery({
      panel,
      variables: incoming.document.spec.variables,
      variableValues: {},
      timeWindow
    });
    expect(resolved.state).toBe('ready');
    if (resolved.state !== 'ready') throw new Error('Unresolved query');
    const back = buildDashboardViewPath('water', {}, timeZone, { window: timeWindow });
    const explore = buildDashboardPanelExploreLink(resolved.query, timeZone, back);
    expect(explore.state).toBe('ready');
    if (explore.state !== 'ready') throw new Error('Missing link');
    const search = new URLSearchParams(explore.path.split('?')[1]);
    expect(parseExploreQuery(search)).toMatchObject({ start: from, end: query.end, timeZone });
    expect(search.get('dashboardReturnTo')).toBe(back);
    const long = { from, to: query.end + 1 };
    expect(buildExploreDashboardHandoff({ ...query, end: long.to }, { ...options, timeWindow: long }).state).toBe(
      'unsupported'
    );
    expect(
      readDashboardPanelHandoff({
        ...created.handoff,
        timeWindow: long,
        returnTo: created.handoff.returnTo.replace('end=' + query.end, 'end=' + long.to)
      })
    ).toBeUndefined();
    if (maximum > metricDayMs) {
      const source = new URL(created.handoff.returnTo, 'https://example.test');
      source.searchParams.delete('metricPlan');
      expect(
        readDashboardPanelHandoff({ ...created.handoff, returnTo: source.pathname + source.search })
      ).toBeUndefined();
      source.searchParams.set('signal', 'logs');
      expect(
        readDashboardPanelHandoff({ ...created.handoff, returnTo: source.pathname + source.search })
      ).toBeUndefined();
    }
  }
);

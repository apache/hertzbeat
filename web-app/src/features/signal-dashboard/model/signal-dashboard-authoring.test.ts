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

import { addEmptyDashboardPanel } from './signal-dashboard-panels';
import { monitorDashboardBatchHandoff } from './monitor-dashboard-handoff';
import { readDashboardPanelHandoff, appendDashboardHandoff } from './signal-dashboard-handoff';
import { expect, it } from 'vitest';
import fixture from '@/platform/perses/model/fixtures/supported-dashboard.json';
import { dashboardGrids, parseHertzBeatDashboardDocument } from '@/platform/perses';
import {
  appendDashboardPanel,
  moveDashboardPanel,
  addDashboardGroup,
  duplicateDashboardPanel,
  blankDashboard,
  copyDashboard,
  updateDashboardLayout,
  removeDashboardPanel,
  restoreRemovedDashboardPanel,
  projectDashboardItems
} from './signal-dashboard-authoring';

it('creates a valid empty standard document and copies without changing the original', () => {
  const blank = blankDashboard('stable-new-key', 'New dashboard');
  expect(parseHertzBeatDashboardDocument(blank)).toEqual(blank);
  expect(blank.spec.panels).toEqual({});
  const original = parseHertzBeatDashboardDocument(fixture);
  const copy = copyDashboard(original, 'stable-copy-key', 'Copy');
  expect(copy.metadata.name).toBe('stable-copy-key');
  expect(copy.spec.panels).toEqual(original.spec.panels);
  expect(original).toEqual(fixture);
});

it('appends a new unique panel below existing geometry without rewriting untouched fields', () => {
  const original = parseHertzBeatDashboardDocument(fixture);
  const next = appendDashboardPanel(original, original, 'new-panel', 'logs');
  expect(Object.keys(next.spec.panels)).toHaveLength(5);
  expect(next.spec.panels['new-panel']).toEqual(original.spec.panels.logs);
  expect(dashboardGrids(next.spec.layouts)[0]!.items.at(-1)).toMatchObject({ x: 0, y: 16, width: 24 });
  expect(original).toEqual(fixture);
});

it('rejects a conflicting incoming variable instead of changing the new panel scope', () => {
  const original = parseHertzBeatDashboardDocument(fixture);
  const incoming = structuredClone(original);
  incoming.spec.variables[0]!.spec.name = 'environment';
  expect(() => appendDashboardPanel(original, incoming, 'new-panel', 'logs')).toThrow();
  expect(original).toEqual(fixture);
});

it('accepts an explicit valid layout but rejects overlaps without mutating the original', () => {
  const original = parseHertzBeatDashboardDocument(fixture);
  const items = structuredClone(dashboardGrids(original.spec.layouts)[0]!.items);
  items[0]!.height = 7;
  expect(dashboardGrids(updateDashboardLayout(original, items).spec.layouts)[0]!.items[0]!.height).toBe(7);
  items[0]!.height = 9;
  expect(() => updateDashboardLayout(original, items)).toThrow();
  expect(original).toEqual(fixture);
});

it('projects mixed-height panels cumulatively on narrow screens without changing canonical geometry', () => {
  const original = dashboardGrids(parseHertzBeatDashboardDocument(fixture).spec.layouts)[0]!.items;
  original[0]!.height = 12;
  original[1]!.height = 4;
  const snapshot = structuredClone(original);
  const projected = projectDashboardItems(original, true);
  expect(projected[0]!.y).toBe(0);
  expect(projected[1]!.y).toBe(12);
  expect(projected[2]!.y).toBe(16);
  expect(original).toEqual(snapshot);
});

it('places a monitor-detail handoff beside an existing native trend', () => {
  const handoff = monitorDashboardBatchHandoff(
    { id: 42, app: 'website' },
    [{ group: 'summary', field: 'responseTime', title: 'Response time' }],
    'Response time',
    { from: 1000, to: 3000, timeZone: 'UTC' }
  );
  expect(readDashboardPanelHandoff(handoff)).toMatchObject({
    timeWindow: { from: 1000, to: 3000 },
    returnTo: '/monitors/42?start=1000&end=3000&timeZone=UTC'
  });
  const document = parseHertzBeatDashboardDocument(handoff.document);
  const next = appendDashboardPanel(document, document, 'second', 'monitor');
  expect(dashboardGrids(next.spec.layouts)[0]!.items[1]).toMatchObject({ x: 12, y: 0, width: 12, height: 6 });
  expect(next.spec.panels.second).toEqual(document.spec.panels.monitor);
});

it('accepts multiple chartable fields from the same monitor and rejects a mixed-monitor batch', () => {
  const monitor = { id: 7, app: 'linux' };
  const specs = [
    { group: 'cpu', field: 'usage', title: 'CPU' },
    { group: 'disk', field: 'read', dimension: 'device', title: 'Disk' }
  ];
  const window = { from: 1788631200000, to: 1788633000000, timeZone: 'UTC' };
  const handoff = monitorDashboardBatchHandoff(monitor, specs, 'Host', window);
  const incoming = readDashboardPanelHandoff(handoff);
  expect(Object.keys(incoming!.document.spec.panels)).toEqual(['monitor', 'monitor-1']);
  const changed = { ...handoff, document: structuredClone(incoming!.document) };
  const query = changed.document.spec.panels['monitor-1']!.spec.queries[0]!.spec.plugin.spec.query;
  if (query.signal !== 'metrics' || query.queryKind !== 'time-series' || query.metric.monitor?.mode !== 'fixed')
    throw new Error('Fixture');
  query.metric.monitor.ids = [8];
  expect(readDashboardPanelHandoff(changed)).toBeUndefined();
  expect(() =>
    monitorDashboardBatchHandoff(
      monitor,
      Array.from({ length: 25 }, () => specs[0]!),
      'Host',
      window
    )
  ).toThrow();
});

it('appends a whole monitor batch once, without modifying a full destination or the source', () => {
  const metric = { group: 'summary', field: 'latency', title: 'Time' };
  const batch = (length: number) =>
    monitorDashboardBatchHandoff(
      { id: 7, app: 'website' },
      Array.from({ length }, (_, index) => ({ ...metric, field: 'field' + index })),
      'Website',
      { from: 1000, to: 2000, timeZone: 'UTC' }
    );
  const source = readDashboardPanelHandoff(batch(2))!.document;
  const target = readDashboardPanelHandoff(batch(22))!.document;
  const full = appendDashboardHandoff(target, source)!;
  expect(Object.keys(full.spec.panels)).toHaveLength(24);
  expect(Object.keys(target.spec.panels)).toHaveLength(22);
  expect(Object.keys(source.spec.panels)).toHaveLength(2);
  expect(appendDashboardHandoff(full, source)).toBeUndefined();
  expect(Object.keys(full.spec.panels)).toHaveLength(24);
  for (const returnTo of [
    '/monitors/8?start=1000&end=2000&timeZone=UTC',
    '/monitors/7?start=1000&end=2001&timeZone=UTC',
    '/monitors/7?start=1000&end=2000&timeZone=Asia%2FShanghai',
    '/monitors/7?start=1000&end=2000&timeZone=UTC&start=1000',
    '/explore?signal=metrics&start=1000&end=2000&timeZone=UTC'
  ])
    expect(readDashboardPanelHandoff({ ...batch(1), returnTo })).toBeUndefined();
});

it('copies a maximum-length valid name without throwing or changing its source', () => {
  const original = blankDashboard('source', 'a'.repeat(255));
  const next = copyDashboard(original, 'copy', original.spec.display.name + ' copy');
  expect(next.metadata.name).toBe('copy');
  expect(next.spec.display.name).toBe(original.spec.display.name);
  expect(original.metadata.name).toBe('source');
});

it('removes a panel while another query is an invalid local draft, without claiming it is valid', () => {
  const draft = parseHertzBeatDashboardDocument(structuredClone(fixture));
  const query = draft.spec.panels.jvm!.spec.queries[0]!.spec.plugin.spec.query;
  if (query.signal !== 'metrics' || query.queryKind !== 'time-series') throw new Error('Metric fixture');
  query.metric.name = '';
  const next = removeDashboardPanel(draft, 'logs');
  expect(next.spec.panels.logs).toBeUndefined();
  expect(dashboardGrids(next.spec.layouts)[0]!.items.some(item => item.content.$ref.endsWith('/logs'))).toBe(false);
  expect(() => parseHertzBeatDashboardDocument(next)).toThrow();
  expect(draft.spec.panels.logs).toBeDefined();
});

it('restores only the removed panel and its original position without overwriting other edits', () => {
  const before = parseHertzBeatDashboardDocument(fixture);
  const draft = removeDashboardPanel(before, 'logs');
  draft.spec.panels.jvm!.spec.display.name = 'Renamed';
  const restored = restoreRemovedDashboardPanel(draft, before, 'logs');
  expect(restored.spec.panels.logs).toEqual(before.spec.panels.logs);
  expect(restored.spec.panels.jvm!.spec.display.name).toBe('Renamed');
  expect(restored.spec.layouts).toEqual(before.spec.layouts);
  expect(draft.spec.panels.logs).toBeUndefined();
});

it('restores into free space if a new panel occupies the former position', () => {
  const before = parseHertzBeatDashboardDocument(fixture);
  const draft = removeDashboardPanel(before, 'logs');
  draft.spec.panels.replacement = before.spec.panels.logs!;
  const items = dashboardGrids(draft.spec.layouts)[0]!.items;
  const original = dashboardGrids(before.spec.layouts)[0]!.items.find(item => item.content.$ref.endsWith('/logs'))!;
  items.push({ ...original, content: { $ref: '#/spec/panels/replacement' } });
  const restored = restoreRemovedDashboardPanel(draft, before, 'logs');
  const restoredItems = dashboardGrids(restored.spec.layouts)[0]!.items;
  expect(restoredItems.find(item => item.content.$ref.endsWith('/replacement'))).toEqual(items.at(-1));
  expect(restoredItems.find(item => item.content.$ref.endsWith('/logs'))).not.toEqual(original);
  expect(parseHertzBeatDashboardDocument(restored)).toEqual(restored);
});

it('retains the incoming analytical height when adding to a new or existing dashboard', () => {
  const incoming = parseHertzBeatDashboardDocument(fixture);
  const source = dashboardGrids(incoming.spec.layouts)[0]!.items.find(
    item => item.content.$ref === '#/spec/panels/logs'
  )!;
  source.height = 16;
  source.y = 20;
  for (const target of [blankDashboard('empty-target', 'Empty target'), parseHertzBeatDashboardDocument(fixture)]) {
    const result = appendDashboardPanel(target, incoming, 'analysis-panel', 'logs');
    expect(dashboardGrids(result.spec.layouts)[0]!.items.at(-1)).toMatchObject({ x: 0, width: 24, height: 16 });
    expect(dashboardGrids(result.spec.layouts)[0]!.items.at(-1)?.y).toBe(
      dashboardGrids(target.spec.layouts)[0]!.items.length ? 16 : 0
    );
  }
  expect(source).toMatchObject({ height: 16, y: 20 });
});

it('round-trips independent collapsible grids with unique panel references', () => {
  const original = parseHertzBeatDashboardDocument(fixture);
  original.spec.layouts.push({
    kind: 'Grid',
    spec: { display: { title: 'Services', collapse: { open: false } }, items: [] }
  });
  const moved = moveDashboardPanel(original, 'logs', 1);
  const cloned = duplicateDashboardPanel(moved, 'logs', 'copy', 'Copy');
  const checked = parseHertzBeatDashboardDocument(cloned);
  expect(dashboardGrids(checked.spec.layouts)[1]!.items.map(i => i.content.$ref)).toEqual([
    '#/spec/panels/logs',
    '#/spec/panels/copy'
  ]);
  expect(checked.spec.panels.copy!.spec.queries).toEqual(checked.spec.panels.logs!.spec.queries);
  expect(checked.spec.layouts[1]!.spec.display?.collapse?.open).toBe(false);
  dashboardGrids(checked.spec.layouts)[0]!.items.push(dashboardGrids(checked.spec.layouts)[1]!.items[0]!);
  expect(() => parseHertzBeatDashboardDocument(checked)).toThrow();
  expect(dashboardGrids(original.spec.layouts)[1]!.items).toHaveLength(0);
});

it('adds an empty collapsible group within the document limit', () => {
  const original = blankDashboard('groups', 'Groups');
  let grouped = addDashboardGroup(original, 'Targets');
  expect(grouped.spec.layouts[1]?.spec).toEqual({ display: { title: 'Targets', collapse: { open: true } }, items: [] });
  while (grouped.spec.layouts.length < 24) grouped = addDashboardGroup(grouped, 'Section');
  expect(() => addDashboardGroup(grouped, 'Overflow')).toThrow();
  expect(original.spec.layouts).toHaveLength(1);
});

it('adds three small native readings and two native trends across two rows', () => {
  let draft = blankDashboard('overview', 'Overview');
  const kinds = ['StatChart', 'GaugeChart', 'StatChart', 'TimeSeriesChart', 'TimeSeriesChart'] as const;
  for (const [i, kind] of kinds.entries()) {
    draft = addEmptyDashboardPanel(draft, 'metric-' + i, kind, 0, { kind, source: 'monitor' });
    const panel = draft.spec.panels['metric-' + i]!;
    expect(panel.spec.plugin.kind).toBe(kind);
    expect(panel.spec.queries[0]!.spec.plugin.spec.query).toMatchObject({ metric: { monitor: { mode: 'fixed' } } });
  }
  expect(dashboardGrids(draft.spec.layouts)[0]!.items.map(({ x, y, width, height }) => [x, y, width, height])).toEqual([
    [0, 0, 8, 4],
    [8, 0, 8, 4],
    [16, 0, 8, 4],
    [0, 4, 12, 6],
    [12, 4, 12, 6]
  ]);
});

it('adds a telemetry series with dashboard variables and no monitor binding', () => {
  const original = parseHertzBeatDashboardDocument(fixture);
  const next = addEmptyDashboardPanel(original, 'cart', 'Cart latency', 0, {
    kind: 'TimeSeriesChart',
    source: 'telemetry'
  });
  const query = next.spec.panels.cart!.spec.queries[0]!.spec.plugin.spec.query;
  expect(query).toMatchObject({
    signal: 'metrics',
    queryKind: 'time-series',
    context: { serviceName: '${serviceName}' }
  });
  expect(query).not.toHaveProperty('metric.monitor');
  expect(original.spec.panels.cart).toBeUndefined();
});

it('fills a suitable gap around a manually placed panel without moving its neighbours', () => {
  const source = addEmptyDashboardPanel(blankDashboard('gaps', 'Gaps'), 'original', 'Original', 0, {
    kind: 'StatChart',
    source: 'monitor'
  });
  const original = dashboardGrids(source.spec.layouts)[0]!.items[0]!;
  Object.assign(original, { x: 8, width: 8, height: 6 });
  const trend = addEmptyDashboardPanel(source, 'trend', 'Trend', 0, { kind: 'TimeSeriesChart', source: 'monitor' });
  const filled = addEmptyDashboardPanel(trend, 'stat', 'Reading', 0, { kind: 'StatChart', source: 'monitor' });
  const items = dashboardGrids(filled.spec.layouts)[0]!.items;
  expect(items[0]).toEqual(original);
  expect(items[1]).toMatchObject({ x: 0, y: 6, width: 12, height: 6 });
  expect(items[2]).toMatchObject({ x: 0, y: 0, width: 8, height: 4 });
  expect(projectDashboardItems(items, true).map(item => item.content.$ref)).toEqual([
    '#/spec/panels/stat',
    '#/spec/panels/original',
    '#/spec/panels/trend'
  ]);
  expect(dashboardGrids(source.spec.layouts)[0]!.items).toHaveLength(1);
});

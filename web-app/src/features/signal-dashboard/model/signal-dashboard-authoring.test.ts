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

it('copies a maximum-length valid name without throwing or changing its source', () => {
  const original = blankDashboard('source', 'a'.repeat(255));
  const next = copyDashboard(original, 'copy', original.spec.display.name + ' copy');
  expect(next.metadata.name).toBe('copy');
  expect(next.spec.display.name).toBe(original.spec.display.name);
  expect(original.metadata.name).toBe('source');
});

it('removes a panel while another query is an invalid local draft, without claiming it is valid', () => {
  const draft = parseHertzBeatDashboardDocument(structuredClone(fixture));
  const query = draft.spec.panels.jvm!.spec.queries[0].spec.plugin.spec.query;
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

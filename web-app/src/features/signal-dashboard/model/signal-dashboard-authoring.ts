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

import isEqual from 'lodash/isEqual';
import {
  dashboardLayoutSchema,
  dashboardGrids,
  type DashboardGridItems,
  validDashboardLayout,
  parseHertzBeatDashboardDocument,
  type HertzBeatDashboardDocument
} from '@/platform/perses';

type GridItems = DashboardGridItems;

export function placeDashboardPanel(items: GridItems, id: string, width: number, height: number): GridItems[number] {
  let position = { x: 0, y: Math.max(0, ...items.map(item => item.y + item.height)) };
  if (width < 24) {
    const byRow = [...items].sort((a, b) => a.y - b.y);
    for (let x = 0; x + width <= 24; x++) {
      let y = 0;
      for (const item of byRow) {
        if (x + width <= item.x || x >= item.x + item.width) continue;
        if (y + height <= item.y) break;
        y = Math.max(y, item.y + item.height);
      }
      if (y < position.y) position = { x, y };
      if (position.y === 0) break;
    }
  }
  return { ...position, width, height, content: { $ref: '#/spec/panels/' + id } };
}

export function blankDashboard(key: string, title: string): HertzBeatDashboardDocument {
  return parseHertzBeatDashboardDocument({
    kind: 'Dashboard',
    metadata: { name: key, project: 'hertzbeat' },
    spec: {
      display: { name: title },
      duration: '30m',
      variables: [],
      panels: {},
      layouts: [{ kind: 'Grid', spec: { items: [] } }]
    }
  });
}

export function copyDashboard(
  document: HertzBeatDashboardDocument,
  key: string,
  title: string
): HertzBeatDashboardDocument {
  return parseHertzBeatDashboardDocument({
    ...document,
    metadata: { ...document.metadata, name: key },
    spec: {
      ...document.spec,
      display: { ...document.spec.display, name: title.length <= 255 ? title : document.spec.display.name }
    }
  });
}

export function appendDashboardPanel(
  document: HertzBeatDashboardDocument,
  incoming: HertzBeatDashboardDocument,
  id: string,
  sourceId: string
): HertzBeatDashboardDocument {
  const source = parseHertzBeatDashboardDocument(incoming);
  if (!Object.hasOwn(source.spec.panels, sourceId) || Object.hasOwn(document.spec.panels, id))
    throw new Error('Invalid panel identity');
  const sourceItem = dashboardGrids(source.spec.layouts)
    .flatMap(grid => grid.items)
    .find(item => item.content.$ref === '#/spec/panels/' + sourceId);
  if (!sourceItem) throw new Error('Missing panel layout');
  const next = structuredClone(document);
  for (const variable of source.spec.variables) {
    const existing = next.spec.variables.find(item => item.spec.name === variable.spec.name);
    if (existing && !isEqual(existing, variable)) throw new Error('Conflicting variable definition');
    if (!existing) next.spec.variables.push(variable);
  }
  next.spec.panels[id] = source.spec.panels[sourceId]!;
  const items = dashboardGrids(next.spec.layouts)[0]!.items;
  const panel = next.spec.panels[id];
  const width =
    isNativeMonitorPanel(panel) || panel.spec.plugin.kind === 'HertzBeatEndpointChart' ? sourceItem.width : 24;
  items.push(placeDashboardPanel(items, id, width, sourceItem.height));
  return parseHertzBeatDashboardDocument(next);
}

export function updateDashboardLayout(
  document: HertzBeatDashboardDocument,
  items: GridItems,
  group = 0
): HertzBeatDashboardDocument {
  const next = structuredClone(document);
  const section = dashboardGrids(next.spec.layouts)[group]!;
  const layout = next.spec.layouts[section.layoutIndex]!;
  const moved = items.map(item => ({ ...section.items.find(old => old.content.$ref === item.content.$ref), ...item }));
  section.items.splice(0, section.items.length, ...moved);
  if (
    !dashboardLayoutSchema.safeParse(layout).success ||
    !validDashboardLayout(next.spec.layouts, Object.keys(next.spec.panels))
  )
    throw new Error('Invalid dashboard layout');
  return next;
}

export function panelGroup(document: HertzBeatDashboardDocument, id: string) {
  return dashboardGrids(document.spec.layouts).findIndex(layout =>
    layout.items.some(item => item.content.$ref === '#/spec/panels/' + id)
  );
}

export function removeDashboardPanel(document: HertzBeatDashboardDocument, id: string): HertzBeatDashboardDocument {
  const next = structuredClone(document);
  const group = dashboardGrids(next.spec.layouts)[panelGroup(next, id)]!;
  group.items.splice(
    group.items.findIndex(item => item.content.$ref === '#/spec/panels/' + id),
    1
  );
  delete next.spec.panels[id];
  return next;
}

export function restoreRemovedDashboardPanel(
  document: HertzBeatDashboardDocument,
  before: HertzBeatDashboardDocument,
  id: string
): HertzBeatDashboardDocument {
  const ref = '#/spec/panels/' + id;
  const index = panelGroup(before, id);
  const previous = dashboardGrids(before.spec.layouts)[index]!.items;
  const position = previous.findIndex(item => item.content.$ref === ref);
  const original = previous[position]!;
  const next = structuredClone(document);
  const grids = dashboardGrids(next.spec.layouts);
  const target = (grids[index] ?? grids[0])!.items;
  const overlap = target.some(
    item =>
      item.x < original.x + original.width &&
      item.x + item.width > original.x &&
      item.y < original.y + original.height &&
      item.y + item.height > original.y
  );
  const placement = overlap ? placeDashboardPanel(target, id, original.width, original.height) : original;
  if (placement.y > 1000) return document;
  next.spec.panels[id] = structuredClone(before.spec.panels[id]!);
  target.splice(Math.min(position, target.length), 0, { ...original, ...placement });
  return next;
}

export function addDashboardGroup(document: HertzBeatDashboardDocument, title: string) {
  if (dashboardGrids(document.spec.layouts).length >= 24) throw new Error('Too many dashboard groups');
  const next = structuredClone(document);
  next.spec.layouts.push({ kind: 'Grid', spec: { display: { title, collapse: { open: true } }, items: [] } });
  return next;
}

export function moveDashboardPanel(document: HertzBeatDashboardDocument, id: string, to: number) {
  const from = panelGroup(document, id);
  if (from === to) return document;
  const next = structuredClone(document);
  const source = dashboardGrids(next.spec.layouts)[from]!.items;
  const item = source.splice(
    source.findIndex(item => item.content.$ref === '#/spec/panels/' + id),
    1
  )[0]!;
  const target = dashboardGrids(next.spec.layouts)[to]!.items;
  target.push({ ...item, ...placeDashboardPanel(target, id, item.width, item.height) });
  return next;
}

export function duplicateDashboardPanel(
  document: HertzBeatDashboardDocument,
  id: string,
  copyId: string,
  title: string
) {
  if (Object.keys(document.spec.panels).length >= 24 || Object.hasOwn(document.spec.panels, copyId))
    throw new Error('Invalid panel copy');
  const next = structuredClone(document);
  const copy = structuredClone(next.spec.panels[id]!);
  copy.spec.display.name = title.length <= 255 ? title : copy.spec.display.name;
  next.spec.panels[copyId] = copy;
  const items = dashboardGrids(next.spec.layouts)[panelGroup(document, id)]!.items;
  const geometry = items.find(item => item.content.$ref === '#/spec/panels/' + id)!;
  items.push({ ...geometry, ...placeDashboardPanel(items, copyId, geometry.width, geometry.height) });
  return next;
}

export function projectDashboardItems(items: GridItems, narrow: boolean): GridItems {
  if (!narrow) return items;
  let y = 0;
  return [...items]
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .map(item => {
      const projected = { ...item, x: 0, y, width: 24 };
      y += item.height;
      return projected;
    });
}

export function followsDashboardMonitor(panel: HertzBeatDashboardDocument['spec']['panels'][string]) {
  return panel.spec.queries.some(entry => {
    const query = entry.spec.plugin.spec.query;
    return query.signal === 'metrics' && query.queryKind === 'time-series' && query.metric.monitor?.mode === 'follow';
  });
}

export function isNativeMonitorPanel(panel: HertzBeatDashboardDocument['spec']['panels'][string]) {
  return panel.spec.queries.some(entry => {
    const query = entry.spec.plugin.spec.query;
    return query.signal === 'metrics' && query.queryKind === 'time-series' && !!query.metric.monitor;
  });
}

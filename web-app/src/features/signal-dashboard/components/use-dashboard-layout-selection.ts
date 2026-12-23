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

import { dashboardGrids, type HertzBeatDashboardDocument } from '@/platform/perses';
import { useSourceScopedValue } from '@/shared/query-context';
import type { PanelJsonChange } from '../model/signal-dashboard-editor-model';
import { panelGroup } from '../model/signal-dashboard-authoring';

type Selection = { active: Record<number, number>; layout: number; id?: string };
type Document = HertzBeatDashboardDocument;

/** Keep the definition editor on a visible panel, including when moving or restoring it to a hidden tab. */
export function useDashboardLayoutSelection(doc: Document, commit: (next: Document, json?: PanelJsonChange) => void) {
  const { value, setValue } = useSourceScopedValue<Selection>(doc.metadata.name, { active: {}, layout: 0 });
  const { active, layout, id } = value;
  const grids = dashboardGrids(doc.spec.layouts);
  const tabFor = (index: number) => {
    const section = doc.spec.layouts[index];
    if (section?.kind !== 'Tabs') return undefined;
    return Math.min(active[index] ?? section.spec.defaultTab ?? 0, section.spec.tabs.length - 1);
  };
  const visible = grids.filter(grid => grid.tabIndex === tabFor(grid.layoutIndex));
  const current = visible.find(grid => grid.layoutIndex === layout) ?? visible[0]!;
  const first = current.items[0] ?? visible.find(grid => grid.items.length)?.items[0];
  const panelId =
    id && visible.some(grid => grid.items.some(item => item.content.$ref === '#/spec/panels/' + id))
      ? id
      : first?.content.$ref.slice('#/spec/panels/'.length);
  function reveal(next: Document, key: string) {
    const grid = dashboardGrids(next.spec.layouts)[panelGroup(next, key)];
    if (!grid) return;
    const index = grid.layoutIndex;
    setValue({ id: key, layout: index, active: { ...active, [index]: grid.tabIndex ?? 0 } });
  }
  function update(next: Document, json?: PanelJsonChange) {
    const added = Object.keys(next.spec.panels).find(key => !Object.hasOwn(doc.spec.panels, key));
    if (added) reveal(next, added);
    else if (panelId && panelGroup(next, panelId) !== panelGroup(doc, panelId)) reveal(next, panelId);
    if (json) commit(next, json);
    else commit(next);
  }
  const selectTab = (index: number, tab: number) => setValue({ layout: index, active: { ...active, [index]: tab } });
  return {
    panelId,
    update,
    select: (key: string) => reveal(doc, key),
    tabs: { group: grids.indexOf(current), select: selectTab, tabFor }
  };
}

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

import { z } from 'zod';
import { dashboardPlainTextSchema } from './hertzbeat-dashboard-text';

export const dashboardPanelIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/u);
const variableName = z.enum(['serviceName', 'serviceNamespace', 'environment']);
const groupTitle = dashboardPlainTextSchema
  .min(1)
  .max(128)
  .refine(value => value === value.trim());
const groupDisplay = z
  .object({ title: groupTitle, collapse: z.object({ open: z.boolean() }).strict().optional() })
  .strict();
const itemSchema = z
  .object({
    repeatVariable: z
      .object({
        value: variableName,
        maxPer: z.number().int().min(1).max(24).optional(),
        alignment: z.enum(['horizontal', 'vertical']).optional()
      })
      .strict()
      .optional(),
    x: z.number().int().min(0).max(23),
    y: z.number().int().min(0).max(1000),
    width: z.number().int().min(1).max(24),
    height: z.number().int().min(1).max(100),
    content: z.object({ $ref: z.string().regex(/^#\/spec\/panels\/[A-Za-z0-9_-]{1,128}$/u) }).strict()
  })
  .strict()
  .refine(item => item.x + item.width <= 24);

const itemsSchema = z.array(itemSchema).max(24);
const gridSchema = z
  .object({
    kind: z.literal('Grid'),
    spec: z
      .object({ items: itemsSchema, display: groupDisplay.optional(), repeatVariable: variableName.optional() })
      .strict()
  })
  .strict();
const tabSchema = z
  .object({
    kind: z.literal('Tabs'),
    spec: z
      .object({
        display: groupDisplay.optional(),
        tabs: z
          .array(z.object({ name: groupTitle, items: itemsSchema }).strict())
          .min(1)
          .max(24),
        defaultTab: z.number().int().min(0).max(23).optional()
      })
      .strict()
  })
  .strict();
export const dashboardLayoutSchema = z
  .discriminatedUnion('kind', [gridSchema, tabSchema])
  .refine(layout => layout.kind === 'Grid' || (layout.spec.defaultTab ?? 0) < layout.spec.tabs.length);
type Layout = z.infer<typeof dashboardLayoutSchema>;
export type DashboardGridItems = z.infer<typeof itemsSchema>;

/** Flat destinations for drag, resize and move. Each items array belongs to its original grid or tab. */
export function dashboardGrids(layouts: Layout[]) {
  type Section = {
    items: DashboardGridItems;
    layoutIndex: number;
    tabIndex?: number;
    display?: z.infer<typeof groupDisplay> | undefined;
    repeatVariable?: z.infer<typeof variableName> | undefined;
  };
  return layouts.flatMap((layout, layoutIndex): Section[] =>
    layout.kind === 'Grid'
      ? [{ ...layout.spec, layoutIndex }]
      : layout.spec.tabs.map((tab, tabIndex) => ({
          items: tab.items,
          display: { title: tab.name },
          layoutIndex,
          tabIndex
        }))
  );
}

export function validDashboardLayout(layouts: Layout[], panelIds: string[], names?: Set<string>): boolean {
  const grids = dashboardGrids(layouts);
  if (
    grids.length > 24 ||
    (names &&
      grids.some(
        grid =>
          (grid.repeatVariable && !names.has(grid.repeatVariable)) ||
          grid.items.some(item => item.repeatVariable && !names.has(item.repeatVariable.value))
      ))
  )
    return false;
  const refs = grids.flatMap(grid => grid.items.map(item => item.content.$ref.slice('#/spec/panels/'.length)));
  if (refs.length !== panelIds.length || new Set(refs).size !== refs.length) return false;
  if (!refs.every(ref => panelIds.includes(ref))) return false;
  return grids.every(({ items }) =>
    items.every((item, index) =>
      items
        .slice(index + 1)
        .every(
          other =>
            item.x + item.width <= other.x ||
            other.x + other.width <= item.x ||
            item.y + item.height <= other.y ||
            other.y + other.height <= item.y
        )
    )
  );
}

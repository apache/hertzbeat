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
import { parseHertzBeatDashboardDocument, type HertzBeatDashboardDocument } from '@/platform/perses';
import {
  safeDashboardExploreReturnPath,
  safeMonitorDashboardReturnPath
} from '@/shared/navigation/signal-dashboard-paths';
import type { ExactTimeWindow } from '@/shared/query-context';

import { appendDashboardPanel, isNativeMonitorPanel } from './signal-dashboard-authoring';
import { monitorDashboardPanelLimit } from './monitor-dashboard-handoff';

export type IncomingDashboardPanel = {
  document: HertzBeatDashboardDocument;
  timeWindow: ExactTimeWindow;
  returnTo: string;
};
const handoffSchema = z
  .object({
    version: z.literal(1),
    document: z.unknown(),
    timeWindow: z
      .object({ from: z.number().int().positive().safe(), to: z.number().int().positive().safe() })
      .strict()
      .refine(window => window.to > window.from && window.to - window.from <= 86400000),
    returnTo: z.string()
  })
  .strict();

export function readDashboardPanelHandoff(value: unknown): IncomingDashboardPanel | undefined {
  const parsed = handoffSchema.safeParse(value);
  if (!parsed.success) return undefined;
  const monitorReturn = safeMonitorDashboardReturnPath(parsed.data.returnTo);
  const returnTo = monitorReturn ?? safeDashboardExploreReturnPath(parsed.data.returnTo);
  if (!returnTo) return undefined;
  const params = new URLSearchParams(returnTo.split('?')[1]);
  if (
    Number(params.get('start')) !== parsed.data.timeWindow.from ||
    Number(params.get('end')) !== parsed.data.timeWindow.to
  )
    return undefined;
  try {
    const document = parseHertzBeatDashboardDocument(parsed.data.document);
    const panels = Object.values(document.spec.panels);
    if (monitorReturn) {
      if (!isMonitorBatch(panels, monitorReturn) || document.spec.timezone !== params.get('timeZone')) return;
    } else if (panels.length !== 1 || panels.some(isNativeMonitorPanel)) return;
    return { document, timeWindow: parsed.data.timeWindow, returnTo };
  } catch {
    return undefined;
  }
}

function isMonitorBatch(panels: Array<HertzBeatDashboardDocument['spec']['panels'][string]>, returnTo: string) {
  if (!panels.length || panels.length > monitorDashboardPanelLimit) return false;
  const id = Number(returnTo.split('?')[0]!.split('/').at(-1));
  return panels.every(panel => {
    const query = panel.spec.queries[0]?.spec.plugin.spec.query;
    if (
      panel.spec.plugin.kind !== 'TimeSeriesChart' ||
      panel.spec.queries.length !== 1 ||
      query?.signal !== 'metrics' ||
      query.queryKind !== 'time-series'
    )
      return false;
    const source = query.metric.monitor;
    return source?.mode === 'fixed' && source.ids.length === 1 && source.ids[0] === id;
  });
}

export function appendDashboardHandoff(target: HertzBeatDashboardDocument, source: HertzBeatDashboardDocument) {
  const ids = Object.keys(source.spec.panels);
  if (ids.length + Object.keys(target.spec.panels).length > monitorDashboardPanelLimit) return undefined;
  return ids.reduce((draft, id) => appendDashboardPanel(draft, source, crypto.randomUUID(), id), target);
}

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
import { calendarRangeMs, metricDayMs } from '@/shared/time/metric-calendar-range';
import { signalPanelWindowLimit } from './dashboard-panel-window';
import { metricWindowLimit, parseHertzBeatDashboardDocument, type HertzBeatDashboardDocument } from '@/platform/perses';
import {
  safeDashboardExploreReturnPath,
  safeMonitorDashboardReturnPath
} from '@/shared/navigation/signal-dashboard-paths';
import type { ExactTimeWindow } from '@/shared/query-context';

import { appendDashboardPanel, isNativeMonitorPanel } from './signal-dashboard-authoring';
import { readMapDashboardHandoff } from './service-map-dashboard-handoff';
import { endpointHandoffSchema, readEndpointDashboardHandoff } from './endpoint-dashboard-handoff';
import { monitorDashboardPanelLimit } from './monitor-dashboard-handoff';

export type IncomingDashboardPanel = {
  document: HertzBeatDashboardDocument;
  timeWindow: ExactTimeWindow;
  returnTo: string;
};
const handoffSchema = z
  .object({
    version: z.literal(1),
    document: z.unknown().optional(),
    serviceMapTitle: z.string().trim().min(1).max(255).optional(),
    endpointChart: endpointHandoffSchema.optional(),
    timeWindow: z
      .object({ from: z.number().int().positive().safe(), to: z.number().int().positive().safe() })
      .strict()
      .refine(window => window.to > window.from && window.to - window.from <= calendarRangeMs),
    returnTo: z.string()
  })
  .strict()
  .refine(
    input =>
      [input.document, input.serviceMapTitle, input.endpointChart].filter(value => value !== undefined).length === 1
  );

export function readDashboardPanelHandoff(value: unknown): IncomingDashboardPanel | undefined {
  const parsed = handoffSchema.safeParse(value);
  if (!parsed.success) return undefined;
  if (parsed.data.serviceMapTitle)
    return readMapDashboardHandoff(parsed.data.serviceMapTitle, parsed.data.timeWindow, parsed.data.returnTo);
  if (parsed.data.endpointChart) {
    if (parsed.data.timeWindow.to - parsed.data.timeWindow.from > metricDayMs) return;
    try {
      return readEndpointDashboardHandoff(parsed.data.endpointChart, parsed.data.timeWindow, parsed.data.returnTo);
    } catch {
      return undefined;
    }
  }
  return readSignalHandoff(parsed.data);
}

function resolveSignalSource(input: z.infer<typeof handoffSchema>) {
  const width = input.timeWindow.to - input.timeWindow.from;
  const monitorReturn = safeMonitorDashboardReturnPath(input.returnTo);
  const returnTo = monitorReturn ?? safeDashboardExploreReturnPath(input.returnTo, calendarRangeMs);
  if (!returnTo) return undefined;
  const params = new URLSearchParams(returnTo.split('?')[1]);
  if (width > metricDayMs && width > metricWindowLimit(params.get('metricPlan') ?? undefined)) return undefined;
  if (Number(params.get('start')) !== input.timeWindow.from || Number(params.get('end')) !== input.timeWindow.to)
    return undefined;
  return { width, returnTo, monitorReturn, params };
}

function readSignalHandoff(input: z.infer<typeof handoffSchema>): IncomingDashboardPanel | undefined {
  const source = resolveSignalSource(input);
  if (!source) return undefined;
  const { returnTo, monitorReturn, params, width } = source;
  try {
    const document = parseHertzBeatDashboardDocument(input.document);
    const panels = Object.values(document.spec.panels);
    if (panels.some(panel => width > signalPanelWindowLimit(panel))) return undefined;
    if (monitorReturn) {
      if (!isMonitorBatch(panels, monitorReturn) || document.spec.timezone !== params.get('timeZone')) return;
    } else if (
      panels.length !== 1 ||
      panels.some(
        panel =>
          isNativeMonitorPanel(panel) ||
          panel.spec.plugin.kind === 'HertzBeatEndpointChart' ||
          panel.spec.plugin.kind === 'HertzBeatServiceMap'
      )
    )
      return;
    return { document, timeWindow: input.timeWindow, returnTo };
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

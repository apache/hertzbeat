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

import { dashboardGrids, parseHertzBeatDashboardDocument } from '@/platform/perses';
import { endpointChartView } from '@/shared/navigation/endpoint-chart';
import { canonicalServicesReturnPath, parseServicesQuery } from '@/shared/navigation/services-path';
import type { ExactTimeWindow } from '@/shared/query-context';
import { z } from 'zod';
import { blankDashboard, placeDashboardPanel } from './signal-dashboard-authoring';

export const endpointHandoffSchema = z
  .object({
    title: z.string().trim().min(1).max(255),
    resource: z.string().max(4096),
    view: endpointChartView
  })
  .strict();

export function readEndpointDashboardHandoff(
  graph: z.infer<typeof endpointHandoffSchema>,
  timeWindow: ExactTimeWindow,
  returnTo: string
) {
  if (!canonicalServicesReturnPath(returnTo)) return;
  const query = parseServicesQuery(new URLSearchParams(returnTo.split('?')[1]));
  if (
    !query.observed ||
    !query.serviceName ||
    !query.endpointSelection ||
    !query.timeZone ||
    query.start !== timeWindow.from ||
    query.end !== timeWindow.to
  )
    return;
  const { title, resource, view } = graph;
  const document = blankDashboard(crypto.randomUUID(), title);
  document.spec.timezone = query.timeZone;
  document.spec.panels.endpoint = {
    kind: 'Panel',
    spec: {
      display: { name: title },
      plugin: {
        kind: 'HertzBeatEndpointChart',
        spec: {
          version: 1,
          serviceName: query.serviceName,
          resource,
          view,
          ...(query.serviceNamespace ? { serviceNamespace: query.serviceNamespace } : {}),
          ...(query.environment ? { environment: query.environment } : {})
        }
      },
      queries: []
    }
  };
  const items = dashboardGrids(document.spec.layouts)[0]!.items;
  items.push(placeDashboardPanel(items, 'endpoint', 16, 9));
  return { document: parseHertzBeatDashboardDocument(document), timeWindow, returnTo };
}

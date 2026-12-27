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

import { serviceMapHistoryMs } from '@/shared/navigation/service-map-history';
import { metricDayMs } from '@/shared/time/metric-calendar-range';
import { metricControlWindowLimit, metricWindowLimit, type HertzBeatDashboardDocument } from '@/platform/perses';

export function signalPanelWindowLimit(panel: HertzBeatDashboardDocument['spec']['panels'][string]) {
  const queries = panel.spec.queries;
  if (!queries.length) return metricDayMs;
  return Math.min(
    ...queries.map(entry => {
      const q = entry.spec.plugin.spec.query;
      if (q.signal !== 'metrics') return metricDayMs;
      return q.queryKind === 'composition'
        ? metricWindowLimit(q.plan)
        : metricControlWindowLimit(q.metric.temporalAggregation);
    })
  );
}

export function dashboardPanelWindowLimit(panel: HertzBeatDashboardDocument['spec']['panels'][string]) {
  switch (panel.spec.plugin.kind) {
    case 'HertzBeatEndpointChart':
    case 'HertzBeatServiceMap':
      return serviceMapHistoryMs;
    case 'Markdown':
      return Infinity;
    default:
      return signalPanelWindowLimit(panel);
  }
}

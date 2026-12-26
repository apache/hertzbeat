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

import type { TFunction } from 'i18next';
import type { HertzBeatTraceColumn } from './perses-trace-display';
export function spanColumnLabel(key: HertzBeatTraceColumn) {
  if (key === 'execution' || key === 'httpStatus' || key === 'httpMethod') return `exploreTrace.resultTools.${key}`;
  if (key === 'duration') return 'exploreTrace.analytics.spanDuration';
  if (key === 'traceName') return 'exploreTrace.analytics.fields.operationName';
  if (key === 'service') return 'exploreTrace.analytics.fields.serviceName';
  return `explore.traceColumns.fields.${key}`;
}

const spanWidths: Partial<Record<HertzBeatTraceColumn, number>> = {
  startTime: 156,
  service: 108,
  duration: 61,
  httpMethod: 55,
  httpStatus: 58,
  execution: 90,
  traceId: 240,
  spanCount: 76,
  errorCount: 76
};
const adaptiveWidths: Partial<Record<HertzBeatTraceColumn, string>> = {
  duration: '--hb-span-duration-width',
  httpMethod: '--hb-span-method-width',
  httpStatus: '--hb-span-status-width',
  execution: '--hb-span-execution-width'
};
const compactHeadings = new Set<HertzBeatTraceColumn>(['duration', 'httpMethod', 'httpStatus', 'execution']);
export function spanColumn(id: HertzBeatTraceColumn, sort: 'newest' | 'oldest' | 'duration_desc', t: TFunction) {
  const ordered = id === (sort === 'duration_desc' ? 'duration' : 'startTime');
  const direction = sort === 'oldest' ? ('ascending' as const) : ('descending' as const);
  const minimum = spanWidths[id];
  const adaptive = adaptiveWidths[id];
  return {
    id,
    label: t(spanColumnLabel(id)),
    displayLabel: compactHeadings.has(id) ? t('exploreTrace.resultTools.spanHeading.' + id) : undefined,
    width: adaptive ? `var(${adaptive}, ${minimum}px)` : minimum,
    minWidth: minimum,
    sort: ordered ? direction : undefined
  };
}

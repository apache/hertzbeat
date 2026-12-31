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

import { apiMessagePost } from '@/core/http/api-message';
import { shiftedMetricWindow, type MetricQueryRow } from '@/platform/perses';
import { metricAskResponse, type MetricAskResult, type MetricAskScope } from '../model/metric-ask';

export async function generateMetricProposal(
  scope: MetricAskScope,
  row: MetricQueryRow,
  question: string,
  signal: AbortSignal
): Promise<MetricAskResult> {
  const window = shiftedMetricWindow({ from: scope.start, to: scope.end }, row.timeShiftSeconds);
  if (!window) return { state: 'unsupported' };
  const body = {
    scope: { ...scope, start: window.from, end: window.to },
    currentMetric: row.metric,
    existingFilter: row.metricFilter,
    question
  };
  return metricAskResponse.parse(await apiMessagePost('/api/metrics/query-proposal?source=external', body, { signal }));
}

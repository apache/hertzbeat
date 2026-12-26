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

import { apiMessageGet } from '@/core/http/api-message';
import type { ExactTimeWindow } from '@/shared/query-context';
import type { MetricExploreQuery } from '../model/explore-query';
import { parseMetricCardinality } from '../model/metric-cardinality';
import { buildMetricLabelsPath } from './explore-metric-labels-api';

function metricCardinalityPath(query: MetricExploreQuery, window: ExactTimeWindow, workspace: string) {
  const params = new URLSearchParams(buildMetricLabelsPath(query, window).split('?')[1]);
  params.delete('limit');
  params.set('workspaceId', workspace);
  params.set('evidence', 'cardinality');
  return '/api/ingestion/otlp/metrics/inventory?' + params.toString();
}

export async function loadMetricCardinality(
  query: MetricExploreQuery,
  window: ExactTimeWindow,
  workspace: string,
  signal: AbortSignal
) {
  const path = metricCardinalityPath(query, window, workspace);
  return parseMetricCardinality(await apiMessageGet(path, { signal }), query.query!, window);
}

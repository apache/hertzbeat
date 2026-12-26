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

import { apiMessageGet } from '@/core/http/api-message';
import type { ExactTimeWindow } from '@/shared/query-context';
import { parseServiceInsights } from '../model/service-insights';
import { parseServiceProfileInsights } from '../model/service-profile-insights';
import { parseServiceInfrastructureInsights } from '../model/service-infrastructure-insights';
import { parseServiceLogInsights } from '../model/service-log-insights';

export async function loadServiceInsights(params: string, window: ExactTimeWindow, signal: AbortSignal) {
  const data = await apiMessageGet('/api/entities/services/observations/context/insights?' + params, { signal });
  return parseServiceInsights(data, window);
}

export async function loadServiceLogInsights(params: string, window: ExactTimeWindow, signal: AbortSignal) {
  const data = await apiMessageGet('/api/entities/services/observations/context/log-insights?' + params, { signal });
  return parseServiceLogInsights(data, window);
}

export async function loadServiceProfileInsights(params: string, window: ExactTimeWindow, signal: AbortSignal) {
  const data = await apiMessageGet('/api/entities/services/observations/profiling/insights?' + params, { signal });
  return parseServiceProfileInsights(data, window);
}

export async function loadServiceInfrastructureInsights(params: string, window: ExactTimeWindow, signal: AbortSignal) {
  const data = await apiMessageGet('/api/entities/services/observations/context/infrastructure-insights?' + params, {
    signal
  });
  return parseServiceInfrastructureInsights(data, window);
}

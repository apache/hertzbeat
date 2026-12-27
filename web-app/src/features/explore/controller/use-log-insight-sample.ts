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

import { useQuery } from '@tanstack/react-query';
import type { ExactTimeWindow } from '@/shared/query-context';
import {
  buildLogPatternSamplePath,
  loadLogPatternSample,
  LOG_SAMPLE_LIMIT,
  LOG_SAMPLE_PAGE_SIZE
} from '../api/explore-log-patterns-api';
import type { ExploreLogPreferenceScope } from '../model/explore-log-display-preferences';
import type { LogExploreQuery } from '../model/explore-query';
import { exploreQueryKeys } from './explore-query-keys';

export function logInsightRequest(
  actor: ExploreLogPreferenceScope,
  query: LogExploreQuery,
  window: ExactTimeWindow,
  revision: number,
  total: number
) {
  const path = buildLogPatternSamplePath(query, window);
  const key = exploreQueryKeys.logInsights(actor, path, revision, total);
  return { path, key, total, automatic: total <= LOG_SAMPLE_PAGE_SIZE, limit: LOG_SAMPLE_LIMIT };
}

export function useLogInsightSample(request: ReturnType<typeof logInsightRequest>) {
  return useQuery({
    queryKey: request.key,
    queryFn: ({ signal }) => loadLogPatternSample(request.path, signal, 'patterns', request.total),
    retry: false,
    refetchOnWindowFocus: false,
    gcTime: 0
  });
}

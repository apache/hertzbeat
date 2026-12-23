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
import { loadServiceTrend, serviceTrendParams } from '../api/service-call-trend';
import { classifyTopologyError } from '../api/topology-api';
import type { ServiceTrendScope } from '../model/service-trend';
import { useCallViewer } from './use-call-viewer';
import { topologyQueryKeys } from './topology-query-keys';
export function useServiceMapTrend({ window, source, target, hideInternal }: ServiceTrendScope) {
  const viewer = useCallViewer();
  const params = serviceTrendParams(window, source, target, hideInternal);
  const result = useQuery({
    queryKey: topologyQueryKeys.trend(params.toString(), viewer),
    queryFn: ({ signal }) => loadServiceTrend(params, signal),
    retry: false
  });
  return {
    data: result.data,
    pending: result.isPending,
    failure: result.error && classifyTopologyError(result.error).kind
  };
}

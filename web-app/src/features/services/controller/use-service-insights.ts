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
  loadServiceInsights,
  loadServiceLogInsights,
  loadServiceProfileInsights,
  loadServiceInfrastructureInsights
} from '../api/service-insights';
import { serviceProviderScope } from '../model/service-provider-scope';
import { serviceRead, type ServicesViewModel } from '../model/services-model';
import { servicesQueryKeys } from './services-query-keys';

type Scope = ReturnType<typeof serviceProviderScope>;
type Reader<T> = (params: string, window: ExactTimeWindow, signal: AbortSignal) => Promise<T>;

function useInsightRead<T>(scope: Scope, queryKey: readonly unknown[], read: Reader<T>) {
  const query = useQuery({
    queryKey,
    enabled: Boolean(scope),
    queryFn: ({ signal }) => read(scope!.params, scope!.window, signal),
    retry: false
  });
  return serviceRead(query, Boolean(scope));
}

export function useServiceInsights(state: Pick<ServicesViewModel, 'query'>, workspaceId: string) {
  const scope = serviceProviderScope(state);
  const key = (source: string) => servicesQueryKeys.insightSource(source, scope?.params, workspaceId);
  return {
    scope,
    result: useInsightRead(scope, key('apm'), loadServiceInsights),
    logs: useInsightRead(scope, key('logs'), loadServiceLogInsights),
    profiles: useInsightRead(scope, key('profiling'), loadServiceProfileInsights),
    infrastructure: useInsightRead(scope, key('infrastructure'), loadServiceInfrastructureInsights)
  };
}

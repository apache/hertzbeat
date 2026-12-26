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
import { loadEndpointDependencies, loadEndpointFlow, loadEndpointRequests } from '../api/service-endpoint-requests';
import { serviceRead } from '../model/services-model';
import { servicesQueryKeys } from './services-query-keys';

export function useEndpointRequests(scope: string | undefined, revision: number) {
  const result = useQuery({
    queryKey: servicesQueryKeys.endpointRequests(scope, revision),
    enabled: scope !== undefined,
    queryFn: ({ signal }) => loadEndpointRequests(scope ?? '', signal),
    retry: false
  });
  return serviceRead(result, scope !== undefined);
}

export function useEndpointDependencies(scope: string | undefined, revision: number) {
  const result = useQuery({
    queryKey: servicesQueryKeys.endpointDependencies(scope, revision),
    enabled: scope !== undefined,
    queryFn: ({ signal }) => loadEndpointDependencies(scope ?? '', signal),
    retry: false
  });
  return serviceRead(result, scope !== undefined);
}

export function useEndpointFlow(scope: string, revision: number) {
  const result = useQuery({
    queryKey: servicesQueryKeys.endpointFlow(scope, revision),
    queryFn: ({ signal }) => loadEndpointFlow(scope, signal),
    placeholderData: (previous, query) => (query?.queryKey.at(-2) === scope ? previous : undefined),
    retry: false
  });
  return {
    result: serviceRead({ ...result, isFetching: result.isFetching && !result.data }),
    refreshing: result.isFetching
  };
}

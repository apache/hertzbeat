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
import { loadCostConfiguration, loadServiceCost } from '../api/service-cost';
import { serviceRead } from '../model/services-model';
import { servicesQueryKeys } from './services-query-keys';

export function useServiceCost(scope: string | undefined, workspaceId: string, open: boolean) {
  const enabled = scope !== undefined;
  const configuration = useQuery({
    queryKey: servicesQueryKeys.costConfiguration(workspaceId),
    queryFn: ({ signal }) => loadCostConfiguration(signal),
    enabled,
    retry: false
  });
  const readAllocation = enabled && configuration.data === true && open;
  const costs = useQuery({
    queryKey: servicesQueryKeys.costs(scope, workspaceId),
    queryFn: ({ signal }) => loadServiceCost(scope ?? '', signal),
    enabled: readAllocation,
    retry: false
  });
  return { configuration: serviceRead(configuration, enabled), allocation: serviceRead(costs, readAllocation) };
}

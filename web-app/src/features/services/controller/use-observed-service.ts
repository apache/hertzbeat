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
import { useSession } from '@/core/auth/session-context';
import { servicesExactWindow, type ServicesQuery } from '@/shared/navigation/services-path';
import { loadServiceObservation } from '../api/service-observation';
import { servicesQueryKeys } from './services-query-keys';

export function useObservedService(query: ServicesQuery = {}) {
  const { session } = useSession();
  const workspaceId = session?.workspaceId ?? '';
  const window = servicesExactWindow(query);
  const read = useQuery({
    queryKey: servicesQueryKeys.observation(workspaceId, query),
    queryFn: ({ signal }) => loadServiceObservation(query, workspaceId, signal),
    enabled: Boolean(workspaceId && window && query.serviceName),
    retry: false
  });
  return { read, workspaceId, window };
}

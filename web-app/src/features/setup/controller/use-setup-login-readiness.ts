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

import { requestAbortSignal } from '@/core/http/request-cancellation';
import { loadSetupStatus } from '../api/setup-api';
import { setupQueryKeys } from './setup-query-keys';

// The completion POST is flushed before Manager switches runtimes. The next
// route loads its own JS chunk, so wait for a fresh read from the running app.
// Retrying this GET never replays the configuration or administrator writes.
export function useSetupLoginReadiness(enabled: boolean) {
  return useQuery({
    queryKey: setupQueryKeys.loginReadiness(),
    enabled,
    queryFn: async ({ signal }) => {
      const status = await loadSetupStatus(requestAbortSignal(signal, AbortSignal.timeout(5000)));
      if (status.phase !== 'complete') throw new Error('Setup transition pending');
      return true;
    },
    staleTime: Infinity,
    gcTime: 0,
    retry: 45,
    retryDelay: 1000
  });
}

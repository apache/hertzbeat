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

import { skipToken, useQuery } from '@tanstack/react-query';
import type { ExactTimeWindow } from '@/shared/query-context';
import { useSharedTimeOptional } from '@/shared/time';
import { loadLogResourceContext } from '../api/explore-log-resource-context';
import { exploreQueryKeys } from './explore-query-keys';
import { useLogPreferenceScope } from './use-log-preference-scope';

export function useLogResourceContext(uid: string, window: ExactTimeWindow, source: string | undefined) {
  const actor = useLogPreferenceScope();
  const revision = useSharedTimeOptional()?.refreshRevision ?? 0;
  return useQuery({
    queryKey: exploreQueryKeys.logResourceContext(actor, uid, source, window, revision),
    queryFn: actor ? ({ signal }) => loadLogResourceContext(actor.workspaceId, uid, window, source, signal) : skipToken,
    refetchOnWindowFocus: false,
    retry: false
  });
}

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

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSession } from '@/core/auth/session-context';
import { ApiMessageError } from '@/core/http/api-message';
import { readDerivedMetrics, removeDerivedMetric, writeDerivedMetric } from '../api/derived-metric-api';
import type { ExploreQuery } from '../model/explore-query';
import { exploreQueryKeys } from './explore-query-keys';

export type { DerivedMetricDraft, DerivedMetricEntry } from '../api/derived-metric-api';

export function useDerivedMetricWorkspace(source: ExploreQuery['source']) {
  const { session } = useSession();
  return source !== 'self' && session?.roles.includes('ADMIN') ? session.workspaceId : undefined;
}

export function useDerivedMetrics(workspace: string, after: string, completed: () => void) {
  const client = useQueryClient();
  const list = useQuery({
    queryKey: exploreQueryKeys.derivedMetricPage(workspace, after),
    queryFn: ({ signal }) => readDerivedMetrics(after, signal),
    retry: false
  });
  const refreshRegistry = () => client.invalidateQueries({ queryKey: exploreQueryKeys.derivedMetricRoot(workspace) });
  const refresh = async () => {
    completed();
    await Promise.all([
      refreshRegistry(),
      client.invalidateQueries({
        queryKey: exploreQueryKeys.historyRoot,
        predicate: entry => entry.queryKey.includes('metrics')
      })
    ]);
  };
  const write = useMutation({ mutationFn: writeDerivedMetric, onSuccess: refresh });
  const remove = useMutation({ mutationFn: removeDerivedMetric, onSuccess: refresh });
  const error = write.error ?? remove.error ?? list.error;
  const conflict = error instanceof ApiMessageError && error.status === 409;
  const errorKey = conflict ? 'explore.derivedMetrics.conflict' : 'explore.derivedMetrics.failed';
  function reload() {
    if (conflict) {
      write.reset();
      remove.reset();
      completed();
    }
    void refreshRegistry();
  }
  return {
    list,
    write,
    remove,
    errorKey: error ? errorKey : undefined,
    reload: conflict || list.isError ? reload : undefined
  };
}

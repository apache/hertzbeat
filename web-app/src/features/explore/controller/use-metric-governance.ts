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

import { useState } from 'react';
import { EXPLORE_METRIC_AGGREGATIONS } from '@/platform/perses';
import { useSession } from '@/core/auth/session-context';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiMessageError } from '@/core/http/api-message';
import { applyGovernance, loadPercentileSetting, previewGovernance } from '../api/metric-governance-api';
import { exploreQueryKeys } from './explore-query-keys';

export function useMetricPercentiles(query: { source?: string | undefined; query: string } | undefined) {
  const { session } = useSession();
  const [open, setOpen] = useState(false);
  const name = (query?.query ?? '')
    .trim()
    .replace(/[^A-Za-z0-9_:]/gu, '_')
    .replace(/_+/gu, '_');
  const provider = query?.source ?? 'external';
  const owner = JSON.stringify(session ? [session.username, session.workspaceId, session.roles] : []);
  const result = useQuery({
    queryKey: exploreQueryKeys.metricPercentiles(owner, provider, name),
    enabled: open && Boolean(session?.authenticated) && /^[A-Za-z_:][A-Za-z0-9_:]{0,254}$/u.test(name),
    queryFn: ({ signal }) => loadPercentileSetting(name, provider, signal),
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false
  });
  const setting = result.isError || result.isFetching ? undefined : result.data;
  const inherited = !name || setting === 'inherit';
  return {
    open: setOpen,
    loading: result.isFetching,
    unavailable: result.isError,
    values: EXPLORE_METRIC_AGGREGATIONS.filter(
      value => !value.startsWith('histogram_p') || setting === 'enable' || (inherited && value === 'histogram_p95')
    )
  };
}

export function useMetricGovernance() {
  const client = useQueryClient();
  const preview = useMutation({ mutationFn: previewGovernance });
  const apply = useMutation({
    mutationFn: applyGovernance,
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: exploreQueryKeys.metricGovernanceRoot });
      preview.reset();
      await client.invalidateQueries({
        queryKey: exploreQueryKeys.historyRoot,
        predicate: query => query.queryKey.includes('metrics')
      });
    }
  });
  const error = apply.error ?? preview.error;
  return {
    preview,
    apply,
    busy: apply.isPending || preview.isPending,
    reset: () => {
      preview.reset();
      apply.reset();
    },
    errorKey: !error ? undefined : error instanceof ApiMessageError && error.status === 409 ? 'stale' : 'failed'
  };
}

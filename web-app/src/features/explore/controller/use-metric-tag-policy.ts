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
import { useState } from 'react';
import { useSession } from '@/core/auth/session-context';
import { ApiMessageError } from '@/core/http/api-message';
import type { ExactTimeWindow } from '@/shared/query-context';
import { applyTags, estimateTags } from '../api/metric-tag-policy-api';
import type { ExploreQuery } from '../model/explore-query';
import type { InventoryItem } from '../model/metric-inventory-columns';
import { eligible, tagProposal, type TagProposal } from '../model/metric-tag-policy';
import { exploreQueryKeys } from './explore-query-keys';

export function useMetricTagEntry(
  query: ExploreQuery,
  window: ExactTimeWindow | undefined,
  item: InventoryItem | undefined
) {
  const { session } = useSession();
  const [editor, setEditor] = useState<{ owner: string; names: string[] }>();
  const close = () => setEditor(undefined);
  if (!window || query.source === 'self' || !session?.roles.includes('ADMIN')) return { close };
  const owner = JSON.stringify([session.username, session.workspaceId, window]);
  const open = (names: string[]) => setEditor({ owner, names });
  return {
    governance: session.workspaceId ? { owner, workspace: session.workspaceId, window } : undefined,
    editor: editor?.owner === owner ? { names: editor.names, window } : undefined,
    bulk: () => open([]),
    single: item && eligible(item) ? () => open([item.metricName]) : undefined,
    close
  };
}

export function useMetricTagInventory(names: string[], window: ExactTimeWindow) {
  const { session } = useSession();
  const owner = JSON.stringify([session?.username, session?.workspaceId, session?.roles]);
  const proposal = tagProposal(names, window, { mode: 'all', tags: [] });
  const key = exploreQueryKeys.metricTagPolicy(owner, proposal);
  const basis = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => estimateTags(proposal, signal),
    enabled: names.length > 0,
    retry: false,
    refetchOnWindowFocus: false
  });
  return { basis, workspace: session?.workspaceId };
}

export function useMetricTagActions(applied: () => void) {
  const client = useQueryClient();
  const preview = useMutation({ mutationFn: (proposal: TagProposal) => estimateTags(proposal) });
  const apply = useMutation({
    mutationFn: ({ proposal, receipt }: { proposal: TagProposal; receipt: string }) => applyTags(proposal, receipt),
    onSuccess: async (_, { proposal }) => {
      applied();
      await Promise.all([
        client.invalidateQueries({
          queryKey: exploreQueryKeys.metricLabelsRoot,
          predicate: query => {
            const path = query.queryKey[1];
            if (typeof path !== 'string') return false;
            const params = new URLSearchParams(path.split('?')[1]);
            return params.get('source') !== 'self' && proposal.names.includes(params.get('query') ?? '');
          }
        }),
        client.invalidateQueries({ queryKey: exploreQueryKeys.metricTagPolicyRoot }),
        client.invalidateQueries({
          queryKey: exploreQueryKeys.historyRoot,
          refetchType: 'none',
          predicate: query => query.queryKey.includes('metrics')
        })
      ]);
    }
  });
  const error = apply.error ?? preview.error;
  const errorKey =
    error instanceof ApiMessageError && error.status === 409 ? 'explore.tagPolicy.stale' : 'explore.tagPolicy.failed';
  return { preview, apply, errorKey: error ? errorKey : undefined };
}

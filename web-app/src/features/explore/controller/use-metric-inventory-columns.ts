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
import { exploreQueryKeys } from './explore-query-keys';
import { useSession } from '@/core/auth/session-context';
import { loadInventoryColumns, saveInventoryColumns } from '../api/metric-inventory-layout-api';
import {
  defaultInventoryLayout,
  type InventoryColumn,
  type InventoryLayout,
  type InventoryPreferences
} from '../model/metric-inventory-columns';

export function useMetricInventoryColumns(): InventoryLayout {
  const { session } = useSession();
  const owner =
    session?.authenticated && session.username && session.workspaceId
      ? JSON.stringify([session.workspaceId, session.username])
      : '';
  const queryKey = exploreQueryKeys.metricInventoryColumns(owner);
  const client = useQueryClient();
  const read = useQuery({
    queryKey,
    queryFn: ({ signal }) => loadInventoryColumns(signal),
    enabled: Boolean(owner),
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false
  });
  const write = useMutation({
    mutationKey: queryKey,
    mutationFn: (change: { owner: string; layout: InventoryPreferences; revision: string | null }) =>
      saveInventoryColumns(change.revision, change.layout),
    onSuccess: (doc, change) => client.setQueryData(exploreQueryKeys.metricInventoryColumns(change.owner), doc),
    retry: false
  });
  const locked = !read.isSuccess || read.isFetching || write.isPending || write.isError;
  const current = read.data?.layout ?? defaultInventoryLayout;
  const update = (layout: InventoryPreferences) => {
    if (!locked) write.mutate({ owner, layout, revision: read.data?.revision ?? null });
  };
  return {
    ...current,
    locked,
    failed: read.isError || write.isError,
    retry: () => {
      write.reset();
      void read.refetch();
    },
    toggle: id => {
      if (id === 'metricName') return;
      const visible = current.visible.includes(id)
        ? current.visible.filter(column => column !== id)
        : [...current.visible, id];
      update({ ...current, visible });
    },
    reorder: (visible: InventoryColumn[]) => update({ ...current, visible }),
    resize: (id, size) => update({ ...current, widths: { ...current.widths, [id]: size } }),
    reset: () => update(defaultInventoryLayout)
  };
}

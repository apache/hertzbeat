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
import { ApiMessageError } from '@/core/http/api-message';
import type { ExploreLogPreferenceScope } from '../model/explore-log-display-preferences';
import { readFacetCatalog, saveFacetCatalog } from '../api/log-facet-catalog-api';
import { exploreQueryKeys } from './explore-query-keys';
import type { FacetDefinition, WorkspaceFacetCatalog } from '../model/log-facet-catalog';

type Edit = { base: WorkspaceFacetCatalog; original?: FacetDefinition | undefined };

export function useWorkspaceFacetCatalog(scope: ExploreLogPreferenceScope) {
  const key = exploreQueryKeys.logFacetCatalog(scope.workspaceId, scope.username);
  const cache = useQueryClient();
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<Edit>();
  const read = useQuery(catalogQuery(scope, key));
  const save = useMutation({
    mutationFn: ({ base, definitions }: { base: WorkspaceFacetCatalog; definitions: FacetDefinition[] }) =>
      saveFacetCatalog(scope.workspaceId, base.revision, definitions),
    onSuccess: async data => {
      await cache.cancelQueries({ queryKey: key, exact: true });
      cache.setQueryData(key, data);
      setEdit(undefined);
    }
  });
  const cancel = () => {
    setEdit(undefined);
    save.reset();
  };
  const begin = (original?: FacetDefinition) => {
    if (read.data?.editable) {
      save.reset();
      setEdit({ base: read.data, original });
    }
  };
  const apply = (value?: FacetDefinition) => {
    if (!edit || save.isPending || (!edit.original && !value)) return;
    const definitions = edit.base.definitions.filter(d => d.field !== edit.original?.field);
    if (value) definitions.push(value);
    save.mutate({ base: edit.base, definitions });
  };
  return {
    data: read.isError ? undefined : read.data,
    failed: read.isError,
    open,
    edit,
    busy: save.isPending,
    error: mutationError(save.error),
    show: () => {
      setOpen(true);
      void read.refetch();
    },
    close: () => {
      if (!save.isPending) {
        setOpen(false);
        cancel();
      }
    },
    reload: () => {
      cancel();
      void read.refetch();
    },
    cancel,
    begin,
    apply
  };
}

function mutationError(error: unknown) {
  if (!error) return undefined;
  return error instanceof ApiMessageError && error.status === 409 ? 'changed' : 'failed';
}

function catalogQuery(scope: ExploreLogPreferenceScope, key: ReturnType<typeof exploreQueryKeys.logFacetCatalog>) {
  return {
    queryKey: key,
    retry: false,
    queryFn: ({ signal }: { signal: AbortSignal }) => readFacetCatalog(scope.workspaceId, signal)
  };
}

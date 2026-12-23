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

import { useLayoutEffect, useRef, useState } from 'react';
import { ApiMessageError } from '@/core/http/api-message';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSession } from '@/core/auth/session-context';
import {
  importReferenceTable,
  referenceTable,
  referenceTablePage,
  type ReferenceImport,
  type ReferenceTable
} from '../api/metric-reference-tables';
import { exploreQueryKeys } from './explore-query-keys';

export type { ReferenceTable } from '../api/metric-reference-tables';

export function useMetricReferenceAccess() {
  const { session } = useSession();
  const owner = JSON.stringify([session?.workspaceId, session?.username, session?.roles]);
  const enabled = Boolean(session?.authenticated && session.workspaceId);
  return { owner, enabled, admin: enabled && Boolean(session?.roles.includes('ADMIN')) };
}

export function useReferenceTableCatalog(
  name: string,
  { owner, enabled }: Pick<ReturnType<typeof useMetricReferenceAccess>, 'owner' | 'enabled'>
) {
  const list = useInfiniteQuery({
    queryKey: exploreQueryKeys.referenceTables(owner),
    queryFn: ({ pageParam, signal }) => referenceTablePage(pageParam, signal),
    getNextPageParam: page => page.next,
    initialPageParam: '',
    enabled,
    retry: false
  });
  const selected = useQuery({
    queryKey: exploreQueryKeys.referenceTable(owner, name),
    queryFn: ({ signal }) => referenceTable(name, signal),
    enabled: enabled && Boolean(name),
    staleTime: 0,
    retry: false
  });
  return { list, selected };
}

export function useMetricReferenceTables(
  name: string,
  { owner, enabled, admin }: ReturnType<typeof useMetricReferenceAccess>,
  imported: (table: ReferenceTable) => void
) {
  const client = useQueryClient();
  const { list, selected } = useReferenceTableCatalog(name, { owner, enabled });
  async function saved(table: ReferenceTable) {
    client.setQueryData(exploreQueryKeys.referenceTable(owner, table.name), table);
    await Promise.all([
      client.invalidateQueries({ queryKey: exploreQueryKeys.referenceTables(owner) }),
      client.invalidateQueries({
        queryKey: exploreQueryKeys.historyRoot,
        predicate: query => query.queryKey.includes('metrics')
      })
    ]);
  }
  const importer = useReferenceImport(admin, saved, imported, () => {
    if (name) void selected.refetch();
  });
  const names = list.data?.pages.flatMap(page => page.items.map(item => item.name)) ?? [];
  return { list, selected, names, ...importer };
}

function importError(failure: Error | null) {
  if (!failure) return undefined;
  const status = failure instanceof ApiMessageError ? failure.status : undefined;
  if (status === 409) return 'conflict';
  return status === 400 ? 'invalidImport' : 'unavailable';
}

function useReferenceImport(
  admin: boolean,
  refresh: (table: ReferenceTable) => Promise<void>,
  imported: (table: ReferenceTable) => void,
  reload: () => void
) {
  const [target, edit] = useState<'new' | ReferenceTable>();
  const original = target === 'new' ? undefined : target;
  const lifetime = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, []);
  const upload = useMutation({
    mutationFn: async ({ file, ...draft }: Omit<ReferenceImport, 'csv'> & { file: File }) => {
      const signal = lifetime.current?.signal;
      if (!admin || !signal) throw new Error('Reference import unavailable');
      const csv = await file.text();
      signal.throwIfAborted();
      return importReferenceTable({ ...draft, csv }, signal);
    },
    onSuccess: refresh
  });
  function save(name: string, primaryKey: string, file: File) {
    upload.mutate(
      { name, primaryKey, file, revision: original?.revision ?? null },
      {
        onSuccess: table => {
          imported(table);
          edit(undefined);
        }
      }
    );
  }
  function cancel() {
    edit(undefined);
    upload.reset();
    reload();
  }
  const form = target && { original, busy: upload.isPending, error: importError(upload.error), save, cancel };
  return { edit, form };
}

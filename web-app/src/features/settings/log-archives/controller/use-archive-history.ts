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
import {
  estimateArchive,
  listArchiveResults,
  loadArchiveResult,
  retainArchiveResult,
  searchArchive
} from '../api/archive-history-api';
import { sameQuery, type ArchiveQuery, type ArchiveView } from '../model/archive-history';

const listKey = (workspace: string, reader: string) => ['archive-history', workspace, reader, 'list'] as const;
const pageKey = (workspace: string, reader: string, page: number) => [...listKey(workspace, reader), page] as const;
const viewKey = (workspace: string, reader: string, id: string) =>
  ['archive-history', workspace, reader, 'view', id] as const;

export function useArchiveViews(workspace: string, reader: string, page: number) {
  return useQuery({
    queryKey: pageKey(workspace, reader, page),
    queryFn: ({ signal }) => listArchiveResults(workspace, page, signal),
    retry: false
  });
}
export function useArchiveResult(workspace: string, reader: string, id: string) {
  return useQuery({
    queryKey: viewKey(workspace, reader, id),
    queryFn: ({ signal }) => loadArchiveResult(workspace, id, signal),
    retry: false,
    staleTime: 0
  });
}
export function useRetainArchiveView(workspace: string, reader: string, id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ name, days }: { name: string; days: number }) => retainArchiveResult(workspace, id, name, days),
    onSuccess: view => {
      client.setQueryData(viewKey(workspace, reader, id), view);
      void client.invalidateQueries({ queryKey: listKey(workspace, reader) });
    }
  });
}

function utcInput(value: string | null, fallback: number) {
  const ms = value && /^\d+$/u.test(value) ? Number(value) : NaN;
  return new Date(Number.isSafeInteger(ms) && ms >= 0 && ms <= 18_446_744_073_710 ? ms : fallback)
    .toISOString()
    .slice(0, -1);
}

export function useArchiveSearchForm(
  workspace: string,
  reader: string,
  initialArchive: string,
  start: string | null,
  end: string | null,
  onOpen: (view: ArchiveView) => void
) {
  const client = useQueryClient();
  const [draft, setDraft] = useState(() => ({
    archive: initialArchive,
    filter: '*',
    from: utcInput(start, Date.now() - 86_400_000),
    to: utcInput(end, Date.now())
  }));
  const query = {
    archive: draft.archive,
    query: draft.filter,
    start: Date.parse(draft.from + 'Z'),
    end: Date.parse(draft.to + 'Z')
  };
  const valid =
    /^[a-z0-9][a-z0-9_-]{0,47}$/.test(draft.archive) && draft.filter.trim() !== '' && query.start < query.end;
  const estimate = useMutation({
    mutationFn: async (source: ArchiveQuery) => ({
      scan: await estimateArchive(source),
      source,
      id: crypto.randomUUID()
    })
  });
  const run = useMutation({
    mutationFn: ({ source, id }: { source: ArchiveQuery; id: string }) => searchArchive(workspace, id, source),
    onSuccess: () => void client.invalidateQueries({ queryKey: listKey(workspace, reader) })
  });
  const confirmed = estimate.data && sameQuery(estimate.data.source, query) ? estimate.data : undefined;
  const busy = estimate.isPending || run.isPending;
  return {
    draft,
    valid,
    busy,
    scan: confirmed?.scan,
    estimating: estimate.isPending,
    searching: run.isPending,
    error: run.error ?? estimate.error,
    update: (field: keyof typeof draft, value: string) => setDraft(current => ({ ...current, [field]: value })),
    estimate: () => {
      if (valid && !busy) {
        run.reset();
        estimate.mutate(query);
      }
    },
    search: () => {
      if (confirmed && !busy) run.mutate(confirmed, { onSuccess: onOpen });
    }
  };
}

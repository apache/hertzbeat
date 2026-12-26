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
import { loadArchivePolicy, replaceArchiveRules } from '../api/log-archive-api';
import type { ArchivePolicy, ArchiveRule } from '../model/log-archive-policy';

export function useArchiveOwner() {
  const { session } = useSession();
  if (!session?.workspaceId || !session.username || !session.roles.includes('ADMIN')) return undefined;
  return { workspace: session.workspaceId, reader: session.username };
}

const archivePolicyKey = (workspace: string, reader: string) => ['workspace-log-archives', workspace, reader] as const;

function archiveWriteError(cause: Error | null) {
  if (cause === null) return undefined;
  if (cause instanceof ApiMessageError) {
    switch (cause.status) {
      case 400:
        return 'logArchives.invalid';
      case 401:
      case 403:
        return 'common.permission.roleRequiredDescription';
      case 409:
        if (cause.message === 'archive_destination_unconfigured') return 'logArchives.unconfigured';
        if (cause.message === 'archive_rules_changed') return 'logArchives.conflict';
    }
  }
  return 'logArchives.saveFailed';
}

export function useLogArchivePolicy(workspace: string, reader: string) {
  const client = useQueryClient();
  const key = archivePolicyKey(workspace, reader);
  const current = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => loadArchivePolicy(workspace, signal),
    retry: false,
    refetchOnWindowFocus: false
  });
  const [base, setBase] = useState<ArchivePolicy['policy']>();
  const write = useMutation({
    mutationFn: ({ revision, rules }: { revision: number; rules: ArchiveRule[] }) =>
      replaceArchiveRules(workspace, revision, rules),
    onSuccess: async data => {
      await client.cancelQueries({ queryKey: key, exact: true });
      client.setQueryData(key, data);
      setBase(undefined);
    },
    onError: () => {
      void current.refetch();
    }
  });
  const failure = archiveWriteError(write.error);
  const stale =
    (base !== undefined && current.data !== undefined && base.revision !== current.data.policy.revision) ||
    failure === 'logArchives.conflict';
  return {
    data: current.data,
    loadFailed: current.isError,
    loading: current.isFetching,
    base,
    stale,
    saving: write.isPending,
    error: stale ? 'logArchives.conflict' : failure,
    refresh: () => void current.refetch(),
    edit: () => {
      write.reset();
      setBase(current.data?.policy);
    },
    cancel: () => {
      write.reset();
      setBase(undefined);
    },
    save: (rules: ArchiveRule[]) => {
      if (base && !stale && !write.isPending) write.mutate({ revision: base.revision, rules });
    }
  };
}

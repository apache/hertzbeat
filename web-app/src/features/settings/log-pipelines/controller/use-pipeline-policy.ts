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
import { loadPipelinePolicy, savePipelinePolicy } from '../api/log-pipeline-api';
import type { Pipeline, PipelinePolicy } from '../model/log-pipeline';

export function usePipelineOwner() {
  const { session } = useSession();
  if (!session?.username || !session.workspaceId || !session.roles.includes('ADMIN')) return undefined;
  return { workspace: session.workspaceId, reader: session.username };
}

const policyKey = (workspace: string, reader: string) => ['workspace-log-pipelines', workspace, reader] as const;

export function pipelineError(cause: Error | null, fallback: string) {
  if (!cause) return undefined;
  if (cause instanceof ApiMessageError) {
    if (cause.status === 401 || cause.status === 403) return 'common.permission.roleRequiredDescription';
    if (cause.status === 409 && cause.message === 'pipeline_revision_changed') return 'logPipelines.conflict';
    if (cause.status === 400 && cause.message === 'invalid_log_pipeline') return 'logPipelines.invalid';
    if (cause.status === 400 && cause.message === 'invalid_pipeline_sample') return 'logPipelines.invalidSample';
  }
  return fallback;
}

export function usePipelinePolicy(workspace: string, reader: string) {
  const client = useQueryClient();
  const key = policyKey(workspace, reader);
  const current = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => loadPipelinePolicy(workspace, signal),
    retry: false,
    refetchOnWindowFocus: false
  });
  const [base, setBase] = useState<PipelinePolicy>();
  const write = useMutation({
    retry: false,
    networkMode: 'always',
    mutationFn: (change: { revision: number; pipelines: Pipeline[] }) =>
      savePipelinePolicy(workspace, change.revision, change.pipelines),
    onSuccess: async saved => {
      await client.cancelQueries({ queryKey: key, exact: true });
      client.setQueryData(key, saved);
      setBase(undefined);
    },
    onError: () => {
      void current.refetch();
    }
  });
  const failure = pipelineError(write.error, 'logPipelines.saveFailed');
  const stale =
    failure === 'logPipelines.conflict' ||
    (base !== undefined && current.data !== undefined && base.revision !== current.data.revision);
  return {
    current,
    base,
    stale,
    saving: write.isPending,
    failure,
    edit: () => {
      write.reset();
      setBase(current.data);
    },
    cancel: () => {
      setBase(undefined);
      write.reset();
    },
    save: (pipelines: Pipeline[]) => {
      if (base && !write.isPending && !stale) write.mutate({ revision: base.revision, pipelines });
    }
  };
}

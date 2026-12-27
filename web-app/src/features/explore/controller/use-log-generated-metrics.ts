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

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ApiMessageError } from '@/core/http/api-message';
import { readLogMetrics, saveLogMetric, type GeneratedLogMetric } from '../api/log-generated-metrics';
import { useLogPreferenceScope } from './use-log-preference-scope';

export type { GeneratedLogMetric } from '../api/log-generated-metrics';

const logMetricKey = (workspace: string | undefined, username: string | undefined) =>
  ['log-generated-metrics', workspace, username] as const;

export function useLogGeneratedMetrics() {
  const scope = useLogPreferenceScope();
  const key = logMetricKey(scope?.workspaceId, scope?.username);
  const client = useQueryClient();
  const [edit, setEdit] = useState<{ metric?: GeneratedLogMetric; revision: number }>();
  const list = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => readLogMetrics(signal),
    enabled: Boolean(scope),
    retry: false
  });
  const write = useMutation({
    mutationFn: saveLogMetric,
    onSuccess: state => {
      client.setQueryData(key, state);
      setEdit(undefined);
    }
  });
  const error = write.error ?? list.error;
  const cancel = () => {
    write.reset();
    setEdit(undefined);
  };
  const reload = () => {
    cancel();
    void list.refetch();
  };
  const begin = (metric?: GeneratedLogMetric) => {
    if (list.data) setEdit({ ...(metric && { metric }), revision: list.data.revision });
  };
  const save = (rule: GeneratedLogMetric) => {
    if (edit) write.mutate({ revision: edit.revision, rule, editing: edit.metric?.name ?? null });
  };
  const errorKey =
    error instanceof ApiMessageError && error.status === 409
      ? 'explore.logGenerated.conflict'
      : 'explore.logGenerated.failed';
  return {
    edit,
    begin,
    save,
    cancel,
    reload,
    busy: write.isPending,
    pending: list.isPending,
    rules: list.data?.rules,
    errorKey: error && errorKey
  };
}

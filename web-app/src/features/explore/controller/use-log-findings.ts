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
import { ApiMessageError } from '@/core/http/api-message';
import { loadFindingSources } from '../api/log-finding-source';
import { listLogFindings, removeLogFinding, saveLogFinding } from '../api/log-findings-api';

import { exploreQueryKeys } from './explore-query-keys';

export function usePersonalLogFindings(workspace: string, reader: string, page: number, open: boolean) {
  const client = useQueryClient();
  const invalidate = () => client.invalidateQueries({ queryKey: exploreQueryKeys.logFindings(workspace, reader) });
  const list = useQuery({
    queryKey: exploreQueryKeys.logFindingsPage(workspace, reader, page),
    queryFn: ({ signal }) => listLogFindings(page, signal),
    enabled: open,
    retry: false,
    refetchOnWindowFocus: false
  });
  const save = useMutation({
    mutationFn: saveLogFinding,
    retry: false,
    onSuccess: invalidate,
    onError: invalidateConflict
  });
  const remove = useMutation({
    mutationFn: removeLogFinding,
    retry: false,
    onSuccess: invalidate,
    onError: invalidateConflict
  });
  function invalidateConflict(error: unknown) {
    if (error instanceof ApiMessageError && error.status === 409) void invalidate();
  }
  return { list, save, remove };
}

export function useFindingSources() {
  return useMutation({ mutationFn: loadFindingSources, retry: false, gcTime: 0 });
}

export function findingError(error: unknown) {
  if (error instanceof ApiMessageError) {
    if (error.status === 409) return 'exploreFinding.conflict';
    if (error.status === 401 || error.status === 403) return 'common.permission.additionalRequiredTitle';
  }
  return 'exploreFinding.failed';
}

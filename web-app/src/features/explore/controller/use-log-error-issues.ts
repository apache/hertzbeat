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
import { ApiMessageError } from '@/core/http/api-message';
import type { ExactTimeWindow } from '@/shared/query-context';
import {
  issueScopePath,
  issueReadPath,
  readIssues,
  readIssueMembers,
  issueLifecyclePath,
  readIssueLifecycle,
  updateIssueLifecycle
} from '../api/log-error-issues';
import type { ExploreLogPreferenceScope } from '../model/explore-log-display-preferences';
import type { LogExploreQuery } from '../model/explore-query';
import type { IssueAction, IssueFilters } from '../model/log-error-issues';

export function issueRequest(
  actor: ExploreLogPreferenceScope,
  query: LogExploreQuery,
  window: ExactTimeWindow,
  revision: number
) {
  return { actor, scope: issueScopePath(query, window), revision };
}

export type IssueRequest = ReturnType<typeof issueRequest>;

function issueRootKey(request: IssueRequest) {
  return ['explore-log-error-issues', request.actor] as const;
}

export function issueQueryKey(request: IssueRequest, path: string) {
  return [...issueRootKey(request), path, request.revision] as const;
}

export function useLogErrorIssues(request: IssueRequest, filters: IssueFilters, page: number) {
  const path = issueReadPath(request.scope, filters, page);
  return useQuery({
    queryKey: issueQueryKey(request, path),
    queryFn: ({ signal }) => readIssues(path, signal),
    retry: false,
    refetchOnWindowFocus: false
  });
}

export function useLogIssueMembers(request: IssueRequest, filters: IssueFilters, page: number, id: string) {
  const path = issueReadPath(request.scope, filters, page, id);
  return useQuery({
    queryKey: issueQueryKey(request, path),
    queryFn: ({ signal }) => readIssueMembers(path, id, signal),
    retry: false,
    refetchOnWindowFocus: false
  });
}

export function useLogIssueLifecycle(request: IssueRequest, id: string, page: number) {
  const cache = useQueryClient();
  const path = issueLifecyclePath(request.scope, id, page);
  const key = issueQueryKey(request, path);
  const read = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => readIssueLifecycle(path, signal),
    retry: false
  });
  const edit = useMutation({
    mutationFn: ({ revision, action }: { revision: number; action: IssueAction }) =>
      updateIssueLifecycle(path, revision, action),
    onSettled: () => cache.invalidateQueries({ queryKey: issueRootKey(request) })
  });
  return { read, edit, conflict: edit.error instanceof ApiMessageError && edit.error.status === 409 };
}

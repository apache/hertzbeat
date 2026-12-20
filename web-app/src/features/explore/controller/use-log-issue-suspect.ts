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

import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { apiMessageGet } from '@/core/http/api-message';
import { issueQueryKey } from './use-log-error-issues';
import type { IssueRequest } from './log-issue-request';

const hash = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
const result = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('matched'),
    commit: hash,
    revision: hash,
    release: z.string(),
    path: z.string(),
    line: z.number().int().positive(),
    uid: z.string(),
    firstNs: z.string().regex(/^[0-9]{1,19}$/),
    authored: z.string(),
    nearby: z.array(hash)
  }),
  z.object({
    state: z.enum([
      'missing',
      'unconfigured',
      'insufficient',
      'ambiguous',
      'unavailable',
      'unverified_revision',
      'over_budget'
    ])
  })
]);
export type MatchedCommit = Extract<z.infer<typeof result>, { state: 'matched' }>;

export function useLogIssueSuspect(id: string, request: IssueRequest, open: boolean) {
  const url = new URL(request.scope, 'http://local');
  const source = url.searchParams.get('source');
  const params = new URLSearchParams();
  if (source) params.set('source', source);
  const path =
    url.pathname + '/' + encodeURIComponent(id) + '/suspect-commit' + (params.size ? '?' + params.toString() : '');
  return useQuery({
    queryKey: issueQueryKey(request, path),
    queryFn: async ({ signal }) => result.parse(await apiMessageGet(path, { signal, preserveErrorEnvelope: true })),
    enabled: open,
    refetchOnWindowFocus: false,
    retry: false
  });
}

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

import { apiMessageGet, apiMessagePut } from '@/core/http/api-message';
import type { ExactTimeWindow } from '@/shared/query-context';
import type { LogExploreQuery } from '../model/explore-query';
import { buildLogPatternSamplePath } from './explore-log-patterns-api';

import {
  issueListSchema,
  issueDetailSchema,
  lifecycleSchema,
  type IssueAction,
  type IssueFilters
} from '../model/log-error-issues';

export function issueScopePath(query: LogExploreQuery, window: ExactTimeWindow) {
  const url = new URL(buildLogPatternSamplePath(query, window), 'http://local');
  for (const key of ['pageIndex', 'pageSize', 'sort']) url.searchParams.delete(key);
  return '/api/logs/error-issues?' + url.searchParams.toString();
}

export function issueReadPath(scope: string, filters: IssueFilters, page: number, issue?: string) {
  const url = new URL(scope, 'http://local');
  if (issue) url.pathname += '/' + encodeURIComponent(issue);
  else {
    url.searchParams.set('order', filters.order);
    if (filters.excluded) url.searchParams.set('visibility', 'excluded');
    if (filters.filter) url.searchParams.set('filter', filters.filter);
  }
  if (filters.release) url.searchParams.set('release', filters.release);
  url.searchParams.set('page', String(page));
  return url.pathname + url.search;
}

export async function readIssues(path: string, signal: AbortSignal) {
  return issueListSchema.parse(await apiMessageGet(path, { signal, preserveErrorEnvelope: true }));
}

export async function readIssueMembers(path: string, id: string, signal: AbortSignal) {
  const result = issueDetailSchema.parse(await apiMessageGet(path, { signal, preserveErrorEnvelope: true }));
  if (result.id !== id) throw new Error('Unexpected error issue identity');
  return result;
}

export function issueLifecyclePath(scope: string, id: string, page: number) {
  const url = new URL(scope, 'http://local');
  const params = new URLSearchParams({ page: String(page) });
  if (url.searchParams.has('source')) params.set('source', url.searchParams.get('source')!);
  return url.pathname + '/' + encodeURIComponent(id) + '/lifecycle?' + params.toString();
}

export async function readIssueLifecycle(path: string, signal: AbortSignal) {
  return lifecycleSchema.parse(await apiMessageGet(path, { signal, preserveErrorEnvelope: true }));
}

export async function updateIssueLifecycle(path: string, revision: number, action: IssueAction) {
  return lifecycleSchema.parse(await apiMessagePut(path, { revision, action }, { preserveErrorEnvelope: true }));
}

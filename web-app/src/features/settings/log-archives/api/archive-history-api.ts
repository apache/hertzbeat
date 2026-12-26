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

import { apiMessageGet, apiMessagePut } from '@/core/http/api-message';
import { historyPage, sameQuery, scanEstimate, searchView, type ArchiveQuery } from '../model/archive-history';

const endpoint = '/api/logs/archives';
const diagnostic = { preserveErrorEnvelope: true };
const viewPath = (id: string) => endpoint + '/searches/' + encodeURIComponent(id);

function checkedView(raw: unknown, workspace: string, id: string) {
  const view = searchView.parse(raw);
  if (view.info.workspace !== workspace || view.info.id !== id || view.records.length !== view.info.matches)
    throw new Error('Unexpected archive result identity or population');
  return view;
}

export async function estimateArchive(query: ArchiveQuery) {
  const params = new URLSearchParams({
    archive: query.archive,
    query: query.query,
    start: String(query.start),
    end: String(query.end)
  });
  return scanEstimate.parse(await apiMessageGet(endpoint + '/estimate?' + params.toString(), diagnostic));
}

export async function searchArchive(workspace: string, id: string, query: ArchiveQuery) {
  const view = checkedView(await apiMessagePut(viewPath(id), query, diagnostic), workspace, id);
  if (!sameQuery(view.info.source, query)) throw new Error('Unexpected archive search');
  return view;
}

export async function loadArchiveResult(workspace: string, id: string, signal: AbortSignal) {
  return checkedView(await apiMessageGet(viewPath(id), { signal, ...diagnostic }), workspace, id);
}

export async function retainArchiveResult(workspace: string, id: string, name: string, days: number) {
  const view = checkedView(await apiMessagePut(viewPath(id) + '/retention', { name, days }, diagnostic), workspace, id);
  if (view.info.name !== name.trim() || view.info.days !== days) throw new Error('Unconfirmed archive retention');
  return view;
}

export async function listArchiveResults(workspace: string, page: number, signal: AbortSignal) {
  const result = historyPage.parse(await apiMessageGet(endpoint + '/searches?page=' + page, { signal, ...diagnostic }));
  if (result.workspace !== workspace || result.items.some(item => item.workspace !== workspace))
    throw new Error('Unexpected archive workspace');
  return result;
}

/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import isEqual from 'lodash/isEqual';
import { z } from 'zod';
import { incidentAttempt } from './incident-attempt';
import { ApiMessageError, apiMessageGet, apiMessagePut } from '@/core/http/api-message';
import { parseIncidentMetricQuery } from '../model/incident-metric-query';
import { metricResultState } from '../model/explore-signal-model';
import {
  incidentKey,
  incidentSeverities,
  measuredGraph,
  type IncidentSeverity,
  type IncidentSignal
} from '../model/metric-incident';
import { metricFrameSchema } from './explore-metric-schema';
import { replayIncidentGraph } from './incident-graph-replay';

const base = '/api/incidents';
const summary = z.object({
  key: incidentKey,
  title: z.string().min(1).max(120),
  severity: z.enum(incidentSeverities),
  createdAt: z.number().int().positive()
});
const directory = z.object({ items: z.array(summary).max(25), hasNext: z.boolean() });
const retainedRead = z.object({
  params: z.record(z.string(), z.string()),
  query: z.string(),
  queryMode: z.string().nullable(),
  datasource: z.string(),
  frames: z.array(metricFrameSchema)
});
const document = summary.extend({
  creator: z.string().min(1),
  signal: z.object({
    query: z.unknown(),
    quickTitle: z.string().max(120).nullable(),
    reads: z.array(retainedRead).min(1).max(16)
  })
});
export type IncidentDraft = { key: string; title: string; severity: IncidentSeverity; signal: IncidentSignal };
export async function listIncidents(workspace: string, page: number, signal: AbortSignal) {
  return directory.parse(
    await apiMessageGet(base + '?' + new URLSearchParams({ workspaceId: workspace, page: String(page) }).toString(), {
      signal
    })
  );
}
export async function getIncident(workspace: string, key: string, signal: AbortSignal) {
  const saved = document.parse(
    await apiMessageGet(
      base + '/' + incidentKey.parse(key) + '?' + new URLSearchParams({ workspaceId: workspace }).toString(),
      {
        signal
      }
    )
  );
  const query = parseIncidentMetricQuery(saved.signal.query);
  if (!query || saved.key !== key) throw new Error('Invalid incident graph');
  const data = await replayIncidentGraph(query, saved.signal.reads);
  const result = metricResultState(data);
  if (result.kind !== 'ready') throw new Error('Invalid retained measurements');
  return { ...saved, query, data, series: result.series };
}
export async function declareIncident(workspace: string, identity: string, draft: IncidentDraft) {
  const { title, severity, signal } = draft;
  if (!measuredGraph(await replayIncidentGraph(signal.query, signal.reads), signal.query))
    throw new Error('No visible measured incident signal');
  const body = { title, severity, signal };
  const attempt = incidentAttempt(identity, workspace, body, draft.key);
  const path = base + '/' + incidentKey.parse(attempt.key);
  const scope = new URLSearchParams({ workspaceId: workspace });
  const readPath = path + '?' + scope.toString();
  if (signal.query.source === 'self') scope.set('source', 'self');
  let response;
  try {
    response = await apiMessagePut(path + '?' + scope.toString(), body, {
      headers: { 'X-HertzBeat-Workspace-Id': workspace }
    });
  } catch (error) {
    if (error instanceof ApiMessageError && error.status && error.status >= 400 && error.status < 500) {
      if ([400, 409, 413, 422].includes(error.status)) attempt.settled();
      throw error;
    }
    // A transport failure can follow a committed insert. Reconcile the immutable key with the owning workspace.
    try {
      response = await apiMessageGet(readPath);
    } catch {
      throw error;
    }
  }
  const key = confirmedIncidentKey(response, attempt.key, identity, draft);
  attempt.settled();
  return key;
}

function confirmedIncidentKey(response: unknown, key: string, identity: string, draft: IncidentDraft) {
  const saved = document.parse(response);
  if (
    saved.key !== key ||
    saved.title !== draft.title.trim() ||
    saved.severity !== draft.severity ||
    saved.creator !== identity ||
    !isEqual(saved.signal, draft.signal)
  )
    throw new Error('Incident declaration response mismatch');
  return saved.key;
}

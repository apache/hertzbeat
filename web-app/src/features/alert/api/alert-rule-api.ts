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

import { apiMessageDelete, apiMessageGet, apiMessagePost, apiMessagePut } from '@/core/http/api-message';

import { alertRuleApiRequest, alertRuleWriteApiRequest } from './alert-rule-api-failure';
import {
  AlertRuleContractError,
  buildAlertRulePayload,
  buildAlertRuleTogglePayload,
  normalizeAlertRuleIds,
  type AlertRule,
  type AlertRuleDraft,
  type AlertRulePreviewRequest,
  type AlertRuleQuery
} from '../model/alert-rule-model';
import {
  parseAlertRuleDatasourceStatus,
  parseAlertRuleDetail,
  parseAlertRulePage,
  parseAlertRulePreview
} from './alert-rule-schema';

export function buildAlertRuleListPath(query: AlertRuleQuery) {
  const params = new URLSearchParams({
    pageIndex: String(query.pageIndex),
    pageSize: String(query.pageSize),
    sort: 'id',
    order: 'desc'
  });
  // Spring decodes the parameter before the service deliberately URL-decodes it again.
  if (query.search.trim()) params.set('search', encodeURIComponent(JSON.stringify([query.search.trim()])));
  return `/api/alert/defines?${params.toString()}`;
}

export async function loadAlertRules(query: AlertRuleQuery, signal?: AbortSignal) {
  const path = buildAlertRuleListPath(query);
  const response = await alertRuleApiRequest(
    () => (signal ? apiMessageGet(path, { signal }) : apiMessageGet(path)),
    signal
  );
  return parseAlertRulePage(response, query);
}

export async function loadAlertRule(id: string | number, signal?: AbortSignal) {
  const normalizedId = normalizeId(id);
  const path = `/api/alert/define/${normalizedId}`;
  const response = await alertRuleApiRequest(
    () => (signal ? apiMessageGet(path, { signal }) : apiMessageGet(path)),
    signal
  );
  const detail = parseAlertRuleDetail(response);
  if (detail.id !== normalizedId) throw new AlertRuleContractError('detail id does not match the endpoint');
  return detail;
}

export async function loadAlertRuleDatasourceStatus(signal?: AbortSignal) {
  const path = '/api/alert/define/datasource/status';
  const response = await alertRuleApiRequest(
    () => (signal ? apiMessageGet(path, { signal }) : apiMessageGet(path)),
    signal
  );
  return parseAlertRuleDatasourceStatus(response);
}

function definitionPath(annotations: Record<string, string> | null) {
  return annotations?.hertzbeat_metric_source === 'self' ? '/api/alert/define?source=self' : '/api/alert/define';
}

export async function saveAlertRule(mode: 'new' | 'edit', draft: AlertRuleDraft): Promise<void> {
  if (mode === 'new' && draft.id !== undefined) throw new AlertRuleContractError('create must not carry an id');
  if (mode === 'edit' && draft.id === undefined) throw new AlertRuleContractError('update requires an id');
  const payload = buildAlertRulePayload(draft);
  const path = definitionPath(payload.annotations);
  if (mode === 'new') await alertRuleWriteApiRequest(() => apiMessagePost(path, payload));
  else await alertRuleWriteApiRequest(() => apiMessagePut(path, payload));
}

export async function deleteAlertRules(ids: number[]): Promise<void> {
  const uniqueIds = normalizeAlertRuleIds(ids.map(normalizeId));
  const params = new URLSearchParams();
  uniqueIds.forEach(id => params.append('ids', String(id)));
  await alertRuleWriteApiRequest(() => apiMessageDelete(`/api/alert/defines?${params.toString()}`));
}

export async function updateAlertRuleEnabled(rule: AlertRule, enable: boolean): Promise<void> {
  if (!enable && rule.annotations?.hertzbeat_metric_source === 'self') {
    await alertRuleWriteApiRequest(() => apiMessagePut(`/api/alert/define?disable=${normalizeId(rule.id)}`, undefined));
    return;
  }
  const payload = buildAlertRuleTogglePayload(rule, enable);
  await alertRuleWriteApiRequest(() => apiMessagePut(definitionPath(payload.annotations), payload));
}

export async function previewAlertRule(request: AlertRulePreviewRequest) {
  const path = `/api/alert/define/preview/${encodeURIComponent(request.datasource)}`;
  const { type, expr, provider } = request;
  const response = await alertRuleApiRequest(() => {
    if (type !== 'periodic_metric' && request.datasource !== 'log_window')
      return apiMessageGet(`${path}?${new URLSearchParams({ type, expr })}`);
    const params = new URLSearchParams();
    if (request.end !== undefined) params.set('end', String(request.end));
    if (request.source) params.set('source', request.source);
    return apiMessagePost(params.size ? `${path}?${params}` : path, { type, expr, ...(provider && { provider }) });
  });
  return parseAlertRulePreview(response);
}

function normalizeId(value: string | number) {
  if (typeof value === 'string' && !/^[1-9]\d*$/.test(value)) {
    throw new AlertRuleContractError('id must use canonical positive decimal notation');
  }
  const id = typeof value === 'number' ? value : Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw new AlertRuleContractError('id must be a positive integer');
  return id;
}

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

import { skipToken, useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';

import { readLogMonitorDraft, type LogMonitorDraft } from '@/shared/navigation/log-monitor-draft';
import { readMetricAlertDraft, type MetricAlertDraft } from '@/shared/navigation/metric-alert-draft';
import { alertRoutePaths } from '@/shared/navigation/app-paths';

import { loadAlertRule } from '../api/alert-rule-api';
import {
  alertRuleDraftFromDetail,
  alertRuleFailureKind,
  buildAlertRuleStrategyPatch,
  createAlertRuleDraft,
  type AlertRuleDraft,
  type AlertRuleKind
} from '../model/alert-rule-model';
import {
  freshAlertRuleRouteState,
  type AlertRuleEditorDetailState,
  type AlertRuleRouteState
} from './alert-rule-editor-state';
import { alertRuleQueryKeys } from './alert-rule-query-keys';
import { useAlertRuleEditorIdentity } from './use-alert-rule-editor-identity';

export function useAlertRuleEditorRoute(mode: 'new' | 'edit') {
  const navigate = useNavigate();
  const location = useLocation();
  const { ruleId = '' } = useParams();
  const validId = canonicalId(ruleId);
  const requestedKind = mode === 'new' ? parseAlertRuleKind(location.search) : null;
  const routeSource = `${mode}:${ruleId}:${location.key}:${requestedKind ?? 'missing'}`;
  const routeToken = useMemo(() => Symbol(routeSource), [routeSource]);
  const identity = useAlertRuleEditorIdentity(routeToken);
  const graph = useMemo(
    () => (mode === 'new' && requestedKind === 'periodic' ? readMetricAlertDraft(location.state) : undefined),
    [location.state, mode, requestedKind]
  );
  const logs = useMemo(
    () => (mode === 'new' && requestedKind === 'periodic' ? readLogMonitorDraft(location.state) : undefined),
    [location.state, mode, requestedKind]
  );
  const initialDraft = useMemo(
    () => createInitialDraft(mode, requestedKind, graph, logs),
    [mode, requestedKind, graph, logs]
  );
  const [routeState, setRouteState] = useState<AlertRuleRouteState>(() =>
    freshAlertRuleRouteState(routeSource, routeToken, initialDraft)
  );
  const detailQuery = useAlertRuleDetail(mode, validId);
  const canonicalDraft = resolveCanonicalDraft(mode, initialDraft, detailQuery.data);
  const active =
    routeState.source === routeSource && routeState.token === routeToken
      ? routeState
      : freshAlertRuleRouteState(routeSource, routeToken, canonicalDraft);
  const draft = active.draft ?? canonicalDraft;
  const updateRoute = (patch: Partial<AlertRuleRouteState>) =>
    setRouteState(current => {
      const base =
        current.source === routeSource && current.token === routeToken
          ? current
          : freshAlertRuleRouteState(routeSource, routeToken, draft);
      return { ...base, ...patch };
    });
  return {
    active,
    detail: resolveDetail(mode, validId, detailQuery.isPending, detailQuery.error, draft),
    draft,
    baselineDraft: canonicalDraft,
    requestedKind,
    identity,
    updateRoute,
    retryDetail: () =>
      mode === 'edit' && validId !== null ? detailQuery.refetch().then(() => undefined) : Promise.resolve(),
    cancel: () => {
      if (logs || graph) void navigate((logs ?? graph)!.returnTo, { replace: true });
      else void navigate(alertRoutePaths.rules);
    }
  };
}

function parseAlertRuleKind(search: string): AlertRuleKind | null {
  const value = new URLSearchParams(search).get('kind');
  return value === 'realtime' || value === 'periodic' ? value : null;
}

function createInitialDraft(
  mode: 'new' | 'edit',
  kind: AlertRuleKind | null,
  graph?: MetricAlertDraft,
  logs?: LogMonitorDraft
) {
  if (mode === 'edit' || kind === null) return null;
  const draft = createAlertRuleDraft();
  if (logs)
    return {
      ...draft,
      kind,
      dataType: 'log' as const,
      expr: JSON.stringify(logs.condition),
      logMonitor: { end: logs.end, observed: logs.observed },
      labelsText: 'severity:warning',
      template: logs.condition.version === 2 ? '${alertname} · ${issueId}: ${__value__}' : '${alertname}: ${__value__}',
      period: 60,
      times: 1
    };
  const initial = { ...draft, ...buildAlertRuleStrategyPatch(draft, kind, 'metric') };
  if (!graph) return initial;
  return {
    ...initial,
    name: graph.name,
    metricWindow: graph.datasource === 'metric_window',
    expr: graph.expression,
    template: ['${alertname}: ${__value__}', graph.unit].filter(Boolean).join(' '),
    annotations: {
      hertzbeat_metric_datasource: graph.provider,
      ...(graph.source && { hertzbeat_metric_source: graph.source }),
      ...(graph.unit && { hertzbeat_metric_unit: graph.unit })
    }
  };
}

function resolveCanonicalDraft(
  mode: 'new' | 'edit',
  initialDraft: AlertRuleDraft | null,
  detail: Parameters<typeof alertRuleDraftFromDetail>[0] | undefined
) {
  if (mode === 'new') return initialDraft;
  return detail ? alertRuleDraftFromDetail(detail) : null;
}

function useAlertRuleDetail(mode: 'new' | 'edit', validId: number | null) {
  const detailId = mode === 'edit' ? validId : null;
  return useQuery({
    queryKey: alertRuleQueryKeys.detail(detailId),
    queryFn: detailId === null ? skipToken : ({ signal }) => loadAlertRule(detailId, signal),
    retry: false
  });
}

function resolveDetail(
  mode: 'new' | 'edit',
  id: number | null,
  pending: boolean,
  error: Error | null,
  draft: AlertRuleDraft | null
): AlertRuleEditorDetailState {
  if (mode === 'new') return draft ? { kind: 'ready' } : { kind: 'error' };
  if (id === null) return { kind: 'error' };
  if (pending) return { kind: 'loading' };
  if (error) return { kind: alertRuleFailureKind(error) };
  return draft ? { kind: 'ready' } : { kind: 'loading' };
}

function canonicalId(value: string) {
  if (!/^[1-9]\d*$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

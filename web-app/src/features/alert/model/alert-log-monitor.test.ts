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

import { expect, it } from 'vitest';
import { LOG_MONITOR_EXPRESSION_LIMIT, readLogMonitorDraft } from '@/shared/navigation/log-monitor-draft';
import {
  alertRuleDraftFromDetail,
  buildAlertRulePayload,
  buildAlertRulePreviewRequest,
  buildAlertRuleTogglePayload,
  createAlertRuleDraft,
  validateAlertRuleDraft,
  type AlertRuleDraft
} from './alert-rule-model';

const condition = { version: 1, windowMs: 1999, input: { serviceName: 'checkout' }, comparator: '>=', threshold: 4 };
const expr = JSON.stringify(condition);
const handoff = { condition, end: 7012, observed: 4, returnTo: '/explore?signal=logs' };
it('previews the applied millisecond interval and persists only the rolling condition across edit and toggle', () => {
  expect(readLogMonitorDraft({ logMonitor: handoff })).toEqual(handoff);
  const draft: AlertRuleDraft = {
    ...createAlertRuleDraft(),
    kind: 'periodic',
    dataType: 'log',
    name: 'Checkout',
    expr,
    labelsText: 'severity:warning',
    template: '${__value__}',
    logMonitor: { end: 7012, observed: 4 }
  };
  expect(buildAlertRulePreviewRequest(draft)).toEqual({
    type: 'periodic_log',
    datasource: 'log_window',
    expr,
    end: 7012
  });
  const payload = buildAlertRulePayload(draft);
  expect(payload).toMatchObject({ type: 'periodic_log', datasource: 'log_window', expr });
  expect(payload).not.toHaveProperty('end');
  const saved = { ...payload, id: 12 };
  const edited = alertRuleDraftFromDetail(saved);
  expect(buildAlertRulePreviewRequest(edited)).toEqual({ type: 'periodic_log', datasource: 'log_window', expr });
  expect(buildAlertRulePayload(edited)).toEqual(saved);
  expect(buildAlertRuleTogglePayload(saved, false)).toEqual({ ...saved, enable: false });
  expect(validateAlertRuleDraft({ ...draft, expr: JSON.stringify({ ...condition, threshold: null }) })).toContain(
    'expr'
  );
});

it('round trips an issue monitor without changing its state, population or counting basis', () => {
  const plan = { ...condition, version: 2, issueMeasure: 'users', issueState: 'active', comparator: '>', threshold: 3 };
  expect(readLogMonitorDraft({ logMonitor: { ...handoff, condition: plan } })?.condition).toEqual(plan);
  const restored = alertRuleDraftFromDetail({
    id: 12,
    name: 'Issues',
    type: 'periodic_log',
    datasource: 'log_window',
    expr: JSON.stringify(plan),
    period: 60,
    times: 1,
    enable: true,
    template: '${issueId}',
    labels: {},
    annotations: {}
  });
  expect(validateAlertRuleDraft(restored)).not.toContain('expr');
  expect(buildAlertRulePayload(restored).expr).toBe(JSON.stringify(plan));
  for (const patch of [{ issueState: 'resolved' }, { threshold: -1 }, { measure: { function: 'avg', field: 'x' } }]) {
    expect(readLogMonitorDraft({ logMonitor: { ...handoff, condition: { ...plan, ...patch } } })).toBeUndefined();
  }
});

it('keeps the log-monitor expression limit distinct from the periodic SQL limit for preview and save', () => {
  const sql: AlertRuleDraft = { ...createAlertRuleDraft(), kind: 'periodic', dataType: 'log', expr: 'x'.repeat(2048) };
  const monitor = { ...sql, expr: expr.padEnd(LOG_MONITOR_EXPRESSION_LIMIT), logMonitor: { end: 7012, observed: 4 } };
  for (const [draft, datasource] of [
    [sql, 'sql'],
    [monitor, 'log_window']
  ] as const) {
    expect(buildAlertRulePreviewRequest(draft).datasource).toBe(datasource);
    expect(validateAlertRuleDraft(draft)).not.toContain('expr');
    const tooLong = { ...draft, expr: draft.expr + ' ' };
    expect(() => buildAlertRulePreviewRequest(tooLong)).toThrow();
    expect(validateAlertRuleDraft(tooLong)).toContain('expr');
  }
});

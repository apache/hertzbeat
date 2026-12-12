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
import type { TFunction } from 'i18next';
import { assertionMode } from './browser-assertion';
import type { ReportEntry } from './workflow-report-contract';

const legacyTitles: Record<string, [string, string, string]> = {
  'plan-login': ['login', 'Open page', 'login'],
  'plan-group': ['stepGroup', 'Browser actions', 'stepGroup'],
  'plan-check': ['naturalCheck', 'Visual assertion', 'naturalCheck'],
  'plan-condition': ['condition', 'Condition', 'condition'],
  'plan-report': ['report', 'Pass report', 'passReport'],
  'plan-fail-report': ['report', 'Failure report', 'failureReport']
};
/** Legacy seed names are display-only aliases. Explicit custom titles are never translated. */
export function nodeTitleKey(id: string, type: string, data: Record<string, unknown>) {
  if (data.titleSource === 'custom') return undefined;
  if (typeof data.titleKey === 'string' && /^inspection\.node\.[a-zA-Z]+$/.test(data.titleKey)) return data.titleKey;
  const legacy = legacyTitles[id];
  if (legacy && type === legacy[0] && data.title === legacy[1]) return `inspection.node.${legacy[2]}`;
  return data.title ? undefined : `inspection.node.${type}`;
}
export function nodeTitle(t: TFunction, id: string, type: string, data: Record<string, unknown>) {
  const key = nodeTitleKey(id, type, data);
  return key ? t(key) : typeof data.title === 'string' ? data.title : id;
}
export const entryTitle = (t: TFunction, entry: ReportEntry) => (entry.titleKey ? t(entry.titleKey) : entry.title);
export const executionState = (t: TFunction, state: string) =>
  t(`inspection.execution.state.${state}`, { defaultValue: t('inspection.execution.state.UNKNOWN') });
export function executionRevision(t: TFunction, reference = '') {
  const version = reference.split('@').at(-1) ?? '';
  return version.startsWith('draft-')
    ? t('inspection.workflow.trialVersion', { version: version.slice(6) })
    : t('inspection.execution.version', { version });
}
export const executionStepState = (t: TFunction, type: string, state: string) =>
  executionState(t, state === 'PASSED' && !assertionMode(type) ? 'COMPLETED' : state);
export const executionAction = (t: TFunction, action: string) =>
  t(`inspection.execution.action.${action}`, { defaultValue: t('inspection.execution.action.unknown') });
export const executionError = (t: TFunction, code: string) =>
  t(`inspection.execution.error.${code}`, { defaultValue: t('inspection.execution.error.unknown') });
export const executionDuration = (locale: string, value: number | undefined) =>
  value === undefined
    ? '—'
    : new Intl.NumberFormat(locale, { style: 'unit', unit: 'millisecond', unitDisplay: 'short' }).format(value);
export const executionTime = (locale: string, value: number, timeOnly = false) =>
  new Intl.DateTimeFormat(locale, {
    ...(timeOnly ? {} : { dateStyle: 'medium' as const }),
    timeStyle: 'medium'
  }).format(value);

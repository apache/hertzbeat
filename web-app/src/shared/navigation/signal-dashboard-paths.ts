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

import { normalizeInvestigationTimeZone, type ExactTimeWindow } from '@/shared/query-context';
import { calendarRangeMs, metricDayMs } from '../time/metric-calendar-range';
import { serviceMapHistoryMs } from './service-map-history';
import { applicationRoutePaths } from './app-paths';

export const signalDashboardPath = '/observability/dashboards';

export type DashboardPanelHandoff = {
  version: 1;
  document: unknown;
  timeWindow: ExactTimeWindow;
  returnTo: string;
};

const keyPattern = /^[A-Za-z0-9_.:-]{1,128}$/u;
const variableFields = ['varServiceName', 'varServiceNamespace', 'varEnvironment'] as const;
const routeFields = new Set([
  'dashboard',
  'start',
  'end',
  'timeZone',
  'duration',
  'calendarWindow',
  ...variableFields,
  ...variableFields.map(field => field + 'List')
]);
const durations = new Set(['15m', '30m', '1h', '6h', '24h']);

export function buildSignalDashboardPath(key?: string) {
  if (key === undefined) return signalDashboardPath;
  if (!keyPattern.test(key)) throw new Error('Invalid dashboard key');
  return `${signalDashboardPath}?${new URLSearchParams({ dashboard: key })}`;
}

/** A Dashboard return target carries only known, bounded view state, never an authoring draft. */
export function canonicalSignalDashboardPath(value: string | null | undefined): string | undefined {
  if (value === signalDashboardPath) return value;
  const prefix = `${signalDashboardPath}?`;
  if (!value?.startsWith(prefix) || value.length > 8192 || /[#\\\r\n]|%(?![0-9a-f]{2})/iu.test(value)) return undefined;
  const params = new URLSearchParams(value.slice(prefix.length));
  if (!validDashboardParameters(params)) return undefined;

  const search = params.toString();
  return search ? `${signalDashboardPath}?${search}` : signalDashboardPath;
}

function validDashboardParameters(params: URLSearchParams) {
  const keys = [...params.keys()];
  if (keys.some(key => !routeFields.has(key) || (!key.endsWith('List') && params.getAll(key).length > 1))) return false;
  if (!validLists(params)) return false;
  const key = params.get('dashboard');
  if (key !== null && !keyPattern.test(key)) return false;
  const duration = params.get('duration');
  if (duration !== null && !durations.has(duration)) return false;
  const zone = params.get('timeZone');
  if (zone !== null && normalizeInvestigationTimeZone(zone) !== zone) return false;
  return validDashboardWindow(params, duration);
}

function validDashboardWindow(params: URLSearchParams, duration: string | null) {
  const calendar = params.get('calendarWindow');
  if (!params.has('start') && !params.has('end')) return calendar === null;
  if (duration !== null || (calendar !== null && calendar !== '1')) return false;
  return validExactWindow(params, calendar === '1' ? calendarRangeMs : serviceMapHistoryMs);
}

function validLists(params: URLSearchParams) {
  return variableFields.every(field => {
    const list = params.getAll(field + 'List');
    const scalar = params.get(field);
    if (!list.length) return scalar === '$__all' || validVariableOverride(scalar);
    return (
      scalar === null &&
      list.length <= 100 &&
      new Set(list).size === list.length &&
      list.every(value => value.length > 0 && validVariableOverride(value))
    );
  });
}

function validVariableOverride(value: string | null) {
  if (value === null) return true;
  return (
    value.length <= 256 &&
    value.trim() === value &&
    !Array.from(value).some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127) &&
    !value.includes('${') &&
    !value.includes('$__')
  );
}

/** Navigation safety and a fixed investigation window; Explore retains ownership of query validation. */
export function safeDashboardExploreReturnPath(
  value: string | null | undefined,
  metricMaximum = metricDayMs
): string | undefined {
  const prefix = `${applicationRoutePaths.explore}?`;
  if (!value?.startsWith(prefix) || value.length > 8192 || /[#\\\r\n]|%(?![0-9a-f]{2})/iu.test(value)) return undefined;
  const params = new URLSearchParams(value.slice(prefix.length));
  if (
    new Set(params.keys()).size !== [...params].length ||
    !['metrics', 'logs', 'traces'].includes(params.get('signal') ?? '') ||
    !validExactWindow(
      params,
      params.get('signal') === 'metrics' ? Math.min(metricMaximum, calendarRangeMs) : metricDayMs
    )
  )
    return undefined;
  return `${prefix}${params}`;
}

export function safeMonitorDashboardReturnPath(value: string): string | undefined {
  const path = /^(\/monitors\/[1-9]\d*)\?([^#\\\r\n]+)$/u.exec(value);
  if (!path || value.length > 1024) return undefined;
  const params = new URLSearchParams(path[2]);
  if ([...params].length !== 3 || !validExactWindow(params)) return undefined;
  return path[1] + '?' + params.toString();
}

function validExactWindow(params: URLSearchParams, maximum = metricDayMs) {
  const zone = params.get('timeZone');
  if (!zone || normalizeInvestigationTimeZone(zone) !== zone) return false;
  const start = params.get('start') ?? '';
  const end = params.get('end') ?? '';
  if (!/^[1-9]\d*$/u.test(start) || !/^[1-9]\d*$/u.test(end)) return false;
  const from = Number(start);
  const to = Number(end);
  return Number.isSafeInteger(from) && Number.isSafeInteger(to) && from < to && to - from <= maximum;
}

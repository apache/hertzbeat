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
import { logSeverityCategory, logSeverityLabel } from '@/shared/log-severity';

import type { LogRow } from './explore-signal-contract';
import { validTransactionField } from './explore-log-transactions';

export type PatternSettings = { source: string; groupBy: string[] };
export const defaultPatternSettings: PatternSettings = { source: 'body', groupBy: ['service', 'severity'] };
export type PatternDimension = string | number | boolean | null;

export function patternField(row: LogRow, field: string) {
  if (field === 'body') return row.body;
  if (field === 'service') return row.resource?.['service.name'] ?? row.resource?.service_name;
  if (field === 'builtin:severityCategory') return logSeverityCategory(row.severityNumber);
  if (field === 'severity') return logSeverityLabel(row);
  const split = field.indexOf(':');
  const source = field.slice(0, split) === 'resource' ? row.resource : row.attributes;
  const key = field.slice(split + 1);
  return source && Object.hasOwn(source, key) ? source[key] : null;
}

export function patternDimension(row: LogRow, field: string): PatternDimension {
  const value = patternField(row, field);
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? value : null;
}

export function observedPatternFields(rows: LogRow[]) {
  const fields = new Map<string, boolean>();
  for (const row of rows) {
    for (const source of ['attribute', 'resource'] as const) {
      const data = source === 'attribute' ? row.attributes : row.resource;
      for (const [key, value] of Object.entries(data ?? {})) {
        if (value === undefined || typeof value === 'object') continue;
        const id = source + ':' + key;
        fields.set(id, fields.get(id) === true || typeof value === 'string');
      }
    }
  }
  const ids = [...fields.keys()].filter(validTransactionField).sort();
  return { sources: ['body', ...ids.filter(key => fields.get(key))], dimensions: ['service', 'severity', ...ids] };
}

export function patternFieldLabel(id: string, t: TFunction) {
  if (id === 'body') return t('explore.message');
  if (id === 'service' || id === 'severity') return t('explore.logPatterns.' + id);
  return id.startsWith('attribute:') ? '@' + id.slice(10) : 'resource.' + id.slice(9);
}

export function patternDimensionLabel(value: PatternDimension) {
  if (value === null) return '—';
  if (typeof value !== 'string') return String(value);
  const ambiguous = !value.trim() || ['—', 'true', 'false'].includes(value) || value === String(Number(value));
  return ambiguous ? JSON.stringify(value) : value;
}

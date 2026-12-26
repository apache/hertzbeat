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

import type { LogCalculatedV2 } from '@/shared/log-calculated-v2';
import { logFacetFieldSchema, type LogFacetField } from './explore-log-facets';
import type { InspectorField } from './explore-log-inspector-builtin-model';
import type { LogColumn } from './explore-log-columns';
import type { LogRow } from './explore-signal-contract';

export type SampleRange = { start: number; end: number };

export type CalculatedFieldOrigin = {
  field: LogFacetField;
  row?: LogRow;
  sample?: string;
  extractionSelection?: SampleRange | null;
};

const messageField: LogFacetField = { id: 'builtin:body', source: 'builtin', key: 'body' };

export function inspectorCalculatedSource(field: InspectorField, row?: LogRow): LogFacetField | undefined {
  if (field.column?.kind === 'message') return row?.body == null ? undefined : messageField;
  const target = field.analysis?.field;
  if (target?.source !== 'builtin' || target.key === 'serviceName') return target;
  if (target.key === 'environment' && field.column) return columnCalculatedSource(field.column);
  return undefined;
}

export function columnCalculatedSource(column: LogColumn): LogFacetField | undefined {
  if (column.kind === 'message') return messageField;
  if (column.kind !== 'field' || column.path.length !== 1 || column.scope === 'instrumentationScope') return undefined;
  const key = column.path[0];
  const source = column.scope === 'attributes' ? 'attribute' : 'resource';
  const parsed = logFacetFieldSchema.safeParse({ id: `${source}:${key}`, source, key });
  return parsed.success ? parsed.data : undefined;
}

export function calculatedSourceExpression(field: LogFacetField): string | undefined {
  if (field.source === 'resource') return `resource(${JSON.stringify(field.key)})`;
  if (field.source === 'attribute') return /^[A-Za-z][A-Za-z0-9_.]*$/u.test(field.key) ? `@${field.key}` : undefined;
  if (field.id === 'builtin:body') return 'message';
  if (field.id === 'builtin:serviceName') return 'service';
  return undefined;
}

export function calculatedOutputName(key: string, fields: LogCalculatedV2['fields'] = [], reserved: string[] = []) {
  const normalized = key.replace(/[^A-Za-z0-9_]/gu, '_');
  const base = (/^[A-Za-z]/u.test(normalized) ? normalized : `field_${normalized}`).slice(0, 64);
  const taken = new Set(
    fields.flatMap(field => (field.kind === 'formula' ? [field.name] : field.captures.map(capture => capture.name)))
  );
  for (const name of reserved) taken.add(name);
  let name = base;
  for (let index = 2; taken.has(name); index++) {
    const suffix = `_${index}`;
    name = base.slice(0, 64 - suffix.length) + suffix;
  }
  return name;
}

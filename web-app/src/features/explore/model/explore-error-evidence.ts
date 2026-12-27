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

import type { HertzBeatTraceGanttQueryOutcome } from '@/platform/perses';
import type { JsonValue, LogRow } from './explore-signal-contract';

type Span = NonNullable<Extract<HertzBeatTraceGanttQueryOutcome, { state: 'ready' }>['data']['spans']>[number];
const errorStates = new Set(['ERROR', 'STATUS_CODE_ERROR', '2']);

export function logSummaryEvidence(row: LogRow, body: string | undefined) {
  const attributes = row.attributes;
  const httpStatus = httpFailureStatus(attributes);
  const detail = [attributes?.['exception.message'], attributes?.['error.message'], attributes?.details]
    .map(reportedMessage)
    .find(Boolean);
  return {
    httpStatus,
    detail: detail === body?.trim() ? undefined : detail,
    spanId: (httpStatus || detail) && row.traceId ? row.spanId : undefined
  };
}

function httpFailureStatus(attributes: LogRow['attributes']) {
  const raw = attributes?.['http.response.status_code'] ?? attributes?.['http.status_code'];
  const code = typeof raw === 'string' && /^[45]\d{2}$/u.test(raw.trim()) ? Number(raw) : raw;
  return typeof code === 'number' && Number.isInteger(code) && code >= 400 && code < 600 ? code : undefined;
}

function reportedMessage(value: JsonValue | undefined) {
  return typeof value === 'string' ? value.trim() || undefined : undefined;
}

export function spanErrorEvidence(span: Span) {
  if (!errorStates.has(span.status?.trim().toUpperCase() ?? '')) return undefined;
  const exception = reportedMessage(span.spanAttributes?.['exception.message']) ?? eventException(span.events);
  if (exception) return { message: exception, source: 'exception' as const };
  const message = reportedMessage(span.spanAttributes?.['error.message']) ?? reportedMessage(span.statusMessage);
  return message ? { message, source: 'status' as const } : undefined;
}

export function spanWithErrorEvidence(spans: readonly Span[]) {
  const exceptions: Span[] = [];
  const reported: Span[] = [];
  for (const span of spans) {
    const evidence = spanErrorEvidence(span);
    if (evidence?.source === 'exception') exceptions.push(span);
    if (evidence?.source === 'status') reported.push(span);
  }
  const candidates = exceptions.length > 0 ? exceptions : reported;
  if (candidates.length <= 1) return candidates[0];
  return firstWithoutMatchingDescendant(spans, candidates);
}

function firstWithoutMatchingDescendant(spans: readonly Span[], candidates: readonly Span[]) {
  const parentById = new Map(spans.map(span => [span.spanId, span.parentSpanId]));
  const ancestors = new Set<string>();
  for (const span of candidates) {
    let parent = span.parentSpanId ?? undefined;
    while (parent && !ancestors.has(parent)) {
      ancestors.add(parent);
      parent = parentById.get(parent) ?? undefined;
    }
  }
  return candidates.find(span => !ancestors.has(span.spanId));
}

function eventException(events: Span['events']) {
  for (const event of events ?? []) {
    if (event.name !== 'exception') continue;
    const message = reportedMessage(event.attributes?.['exception.message']);
    if (message) return message;
  }
}

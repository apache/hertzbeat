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

import { z } from 'zod';
import type { ExactTimeWindow } from '@/shared/query-context';
import { traceIdSchema, traceSpanIdSchema } from '@/shared/trace-evidence';

const count = z.number().int().safe().nonnegative();
const sample = z.object({
  traceId: traceIdSchema,
  spanId: traceSpanIdSchema,
  browserSpanId: traceSpanIdSchema,
  seenAt: count
});
const identity = z.object({
  distinct: count.nullable(),
  affected: count.nullable(),
  identifiedRequests: count,
  affectedIdentifiedRequests: count
});
const page = z
  .object({ path: z.string().min(1), requests: count.positive(), affectedRequests: count, sample: sample.nullable() })
  .refine(row => row.affectedRequests <= row.requests);
const action = z
  .object({
    name: z.string().min(1),
    attempts: count.positive(),
    affectedAttempts: count,
    successes: count,
    failures: count,
    unknownOutcomes: count,
    sample: sample.nullable()
  })
  .refine(
    row => row.affectedAttempts <= row.attempts && row.successes + row.failures + row.unknownOutcomes === row.attempts
  );
const rate = z.number().min(0).max(1).nullable();
const conversion = z
  .object({
    attempts: count,
    successes: count,
    failures: count,
    unknownOutcomes: count,
    rate,
    averageJourneyRate: rate,
    measuredJourneys: count
  })
  .refine(
    row =>
      row.attempts === row.successes + row.failures + row.unknownOutcomes &&
      matchesRate(row.rate, row.successes, row.successes + row.failures) &&
      row.measuredJourneys <= row.successes + row.failures &&
      (row.averageJourneyRate !== null) === row.measuredJourneys > 0
  );
const metrics = z.object({
  start: count,
  end: count,
  status: z.enum(['OBSERVED', 'NO_LINKED_BROWSER', 'NO_BACKEND_DATA', 'NO_MATCHING_ACTIVITY']),
  backendRequests: count,
  linkedBackendRequests: count,
  browserRequests: count,
  affectedBrowserRequests: count,
  users: identity,
  accounts: identity,
  sessions: identity,
  pageIdentifiedRequests: count,
  actionLinkedRequests: count,
  classifiedRequests: count,
  errorRate: rate,
  latencySamples: count,
  frontendP95Ms: z.number().finite().nonnegative().nullable(),
  conversion
});
const values = z.array(z.string().min(1));
const impact = metrics.extend({
  totalPages: count,
  totalActions: count,
  sample: sample.nullable(),
  pages: z.array(page),
  actions: z.array(action),
  facets: z.object({ journeys: values, operations: values, views: values }),
  previous: metrics.refine(hasLinkedPopulation).nullable()
});

export type ServiceFrontendImpact = z.output<typeof impact>;
export type FrontendMetrics = z.output<typeof metrics>;
export type FrontendSample = z.output<typeof sample>;

function matchesRate(actual: number | null, numerator: number, denominator: number) {
  return denominator ? actual !== null && Math.abs(actual - numerator / denominator) < 1e-8 : actual === null;
}

function counted(value: number | null, maximum: number): value is number {
  return value !== null && value >= 1 && value <= maximum;
}

function hasIdentityEvidence(data: FrontendMetrics, value: z.output<typeof identity>) {
  const { identifiedRequests, affectedIdentifiedRequests, distinct, affected } = value;
  if (
    identifiedRequests > data.browserRequests ||
    affectedIdentifiedRequests > data.affectedBrowserRequests ||
    affectedIdentifiedRequests > identifiedRequests
  )
    return false;
  if (!identifiedRequests) return distinct === null && affected === null;
  if (!counted(distinct, identifiedRequests)) return false;
  if (!affectedIdentifiedRequests) return affected === (data.affectedBrowserRequests ? null : 0);
  return counted(affected, Math.min(distinct, affectedIdentifiedRequests));
}

function hasLinkedPopulation(data: FrontendMetrics) {
  const { backendRequests, linkedBackendRequests, browserRequests, affectedBrowserRequests } = data;
  return (
    (data.status === 'OBSERVED') === browserRequests > 0 &&
    (data.status === 'NO_BACKEND_DATA') === (backendRequests === 0) &&
    backendRequests >= linkedBackendRequests &&
    linkedBackendRequests >= browserRequests &&
    affectedBrowserRequests <= data.classifiedRequests &&
    data.classifiedRequests <= browserRequests &&
    matchesRate(data.errorRate, affectedBrowserRequests, data.classifiedRequests) &&
    data.latencySamples <= browserRequests &&
    data.latencySamples > 0 === (data.frontendP95Ms !== null) &&
    data.pageIdentifiedRequests <= browserRequests &&
    data.actionLinkedRequests <= browserRequests &&
    [data.users, data.accounts, data.sessions].every(value => hasIdentityEvidence(data, value))
  );
}

function hasMeasuredGroups(data: ServiceFrontendImpact) {
  const pageRequests = data.pages.reduce((sum, row) => sum + row.requests, 0);
  const pageErrors = data.pages.reduce((sum, row) => sum + row.affectedRequests, 0);
  return (
    (data.sample === null || data.browserRequests > 0) &&
    pageRequests <= data.pageIdentifiedRequests &&
    pageErrors <= data.affectedBrowserRequests &&
    data.pages.length <= data.totalPages &&
    data.totalPages <= data.pageIdentifiedRequests &&
    data.actions.length <= data.totalActions &&
    data.totalActions <= data.actionLinkedRequests
  );
}

export function parseServiceFrontendImpact(input: unknown, window: ExactTimeWindow): ServiceFrontendImpact {
  const inWindow = (value: FrontendSample | null) =>
    value === null || (value.seenAt >= window.from && value.seenAt <= window.to);
  const previousStart = window.from - (window.to - window.from);
  return impact
    .refine(hasLinkedPopulation)
    .refine(hasMeasuredGroups)
    .refine(
      data =>
        (data.previous === null
          ? previousStart < 0
          : data.previous.start === previousStart && data.previous.end === window.from) &&
        data.start === window.from &&
        data.end === window.to &&
        inWindow(data.sample) &&
        data.pages.every(row => inWindow(row.sample)) &&
        data.actions.every(row => inWindow(row.sample))
    )
    .parse(input);
}

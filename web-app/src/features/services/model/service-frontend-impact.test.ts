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

import { describe, expect, it } from 'vitest';
import { canonicalServicesReturnPath, parseServicesQuery } from '@/shared/navigation/services-path';
import { isFrontendActivityLabel } from '@/shared/navigation/service-frontend-activity';
import { buildResourceSamplePath } from './services-navigation';
import { parseServiceFrontendImpact } from './service-frontend-impact';

const window = { from: 1000, to: 2000 };
const sample = { traceId: 'a'.repeat(32), spanId: 'b'.repeat(16), browserSpanId: 'c'.repeat(16), seenAt: 2000 };
const anonymous = { distinct: null, affected: null, identifiedRequests: 0, affectedIdentifiedRequests: 0 };
const known = { distinct: 1, affected: 1, identifiedRequests: 2, affectedIdentifiedRequests: 1 };
const conversion = {
  attempts: 1,
  successes: 1,
  failures: 0,
  unknownOutcomes: 0,
  rate: 1,
  averageJourneyRate: 1,
  measuredJourneys: 1
};
const previous = {
  start: 0,
  end: 1000,
  status: 'NO_BACKEND_DATA',
  backendRequests: 0,
  linkedBackendRequests: 0,
  browserRequests: 0,
  affectedBrowserRequests: 0,
  classifiedRequests: 0,
  errorRate: null,
  latencySamples: 0,
  frontendP95Ms: null,
  users: anonymous,
  accounts: anonymous,
  sessions: anonymous,
  pageIdentifiedRequests: 0,
  actionLinkedRequests: 0,
  conversion: {
    attempts: 0,
    successes: 0,
    failures: 0,
    unknownOutcomes: 0,
    rate: null,
    averageJourneyRate: null,
    measuredJourneys: 0
  }
};
const observed = {
  start: 1000,
  end: 2000,
  status: 'OBSERVED',
  backendRequests: 5,
  linkedBackendRequests: 3,
  browserRequests: 2,
  affectedBrowserRequests: 1,
  users: anonymous,
  accounts: anonymous,
  sessions: known,
  pageIdentifiedRequests: 2,
  actionLinkedRequests: 2,
  totalPages: 1,
  totalActions: 1,
  sample,
  classifiedRequests: 2,
  errorRate: 0.5,
  latencySamples: 2,
  frontendP95Ms: 42.3,
  conversion,
  previous,
  facets: { journeys: ['order'], operations: ['place_order'], views: ['/checkout'] },
  pages: [{ path: '/checkout', requests: 2, affectedRequests: 1, sample }],
  actions: [
    { name: 'place_order', attempts: 1, affectedAttempts: 1, successes: 1, failures: 0, unknownOutcomes: 0, sample }
  ]
};

describe('linked frontend activity', () => {
  it('accepts printable multilingual filters and uses the same 128-code-point limit as intake', () => {
    expect(isFrontendActivityLabel('journey', "L'offre d’été")).toBe(true);
    expect(isFrontendActivityLabel('journey', '🛒'.repeat(128))).toBe(true);
    expect(isFrontendActivityLabel('journey', '🛒'.repeat(129))).toBe(false);
    expect(isFrontendActivityLabel('operation', ' payment')).toBe(false);
    expect(isFrontendActivityLabel('view', '/café/:order')).toBe(true);
    expect(isFrontendActivityLabel('view', '/receipt?order=124')).toBe(false);
  });
  it('keeps missing identities, distinct requests and measured application outcomes independent', () => {
    const result = parseServiceFrontendImpact(observed, window);
    expect(result.users).toEqual(anonymous);
    expect(result.sessions).toEqual(known);
    expect(result.browserRequests).toBe(2);
    expect(result.actions[0]).toMatchObject({ affectedAttempts: 1, successes: 1, failures: 0 });
  });

  it('rejects stale samples and counts unsupported by the correlated population', () => {
    for (const invalid of [
      { ...observed, start: 900 },
      { ...observed, sample: { ...sample, seenAt: 2001 } },
      { ...observed, sample: { ...sample, browserSpanId: '0'.repeat(16) } },
      { ...observed, users: { ...anonymous, affected: 0 } },
      { ...observed, affectedBrowserRequests: 3 },
      { ...observed, pages: [{ ...observed.pages[0], requests: 4 }] },
      { ...observed, actions: [{ ...observed.actions[0], failures: 1 }] }
    ])
      expect(() => parseServiceFrontendImpact(invalid, window)).toThrow();
  });

  it('retains measured impact when the only linked trace has conflicting spans', () => {
    const result = parseServiceFrontendImpact(
      {
        ...observed,
        sample: null,
        pages: observed.pages.map(row => ({ ...row, sample: null })),
        actions: observed.actions.map(row => ({ ...row, sample: null }))
      },
      window
    );
    expect(result.pages[0]?.sample).toBeNull();
    expect(result.affectedBrowserRequests).toBe(1);
  });

  it('retains separate browser latency and measured conversion denominators in both periods', () => {
    const result = parseServiceFrontendImpact(observed, window);
    expect(result.previous).toEqual(previous);
    expect(result.frontendP95Ms).toBe(42.3);
    expect(result.conversion.rate).toBe(1);
    expect(result.errorRate).toBe(0.5);
    for (const change of [
      { previous: { ...previous, start: 9 } },
      { errorRate: 0.25 },
      { latencySamples: 0 },
      { conversion: { ...conversion, successes: 0 } }
    ])
      expect(() => parseServiceFrontendImpact({ ...observed, ...change }, window)).toThrow();
  });

  it('restores the selected journey, operation and view when returning from a backend sample', () => {
    const frontendActivity = { journey: 'order', operation: 'place_order', view: '/checkout/:step' };
    const query = {
      observed: true,
      serviceName: 'checkout',
      start: 1000,
      end: 2000,
      timeZone: 'UTC',
      frontendActivity
    };
    const path = buildResourceSamplePath(query, {
      traceId: sample.traceId,
      spanId: sample.spanId,
      sampleTime: sample.seenAt
    });
    const target = new URL(path!, 'https://hertzbeat.local');
    expect(target.searchParams.get('spanId')).toBe(sample.spanId);
    const back = target.searchParams.get('servicesReturnTo')!;
    expect(canonicalServicesReturnPath(back)).toBe(back);
    expect(parseServicesQuery(new URL(back, target).searchParams)).toEqual(query);
  });
});

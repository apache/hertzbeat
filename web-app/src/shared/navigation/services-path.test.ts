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
import { buildServicesPath, canonicalServicesReturnPath, parseServicesQuery } from './services-path';
const scope = { start: 1000, end: 61000, timeZone: 'UTC', search: 'checkout', environmentFilter: 'prod', pageIndex: 2 };
describe('service directory route enums', () => {
  it.each([{ view: 'unknown' }, { sort: 'risk' }, { order: 'down' }])(
    'normalizes malformed direct scope %o without retaining its page',
    invalid => {
      const path = buildServicesPath({ ...scope, ...invalid });
      const parsed = parseServicesQuery(new URL(path, 'https://hertzbeat.local').searchParams);
      expect(parsed).toMatchObject({ search: 'checkout', environmentFilter: 'prod', start: 1000, end: 61000 });
      expect(parsed.pageIndex).toBeUndefined();
      for (const key of Object.keys(invalid) as Array<keyof typeof invalid>) expect(parsed[key]).toBeUndefined();
      expect(canonicalServicesReturnPath(path)).toBeUndefined();
    }
  );
  it.each(['performance', 'registered'])('preserves valid %s context exactly', view => {
    const query = { ...scope, view, sort: 'latencyP95Ms', order: 'asc' };
    const path = buildServicesPath(query);
    expect(parseServicesQuery(new URL(path, 'https://hertzbeat.local').searchParams)).toEqual(query);
    expect(canonicalServicesReturnPath(path)).toBe(path);
  });
});

it('keeps exact observed service filters, but drops invalid or unrelated evidence state', () => {
  const evidence = {
    frontendActivity: { journey: 'paiement-validé', operation: 'place order', view: '/checkout' },
    insightSource: 'profiling'
  } as const;
  const query = { ...scope, observed: true, serviceName: 'shop', ...evidence };
  const path = buildServicesPath(query);
  const params = new URL(path, 'https://hertzbeat.local').searchParams;
  expect(parseServicesQuery(params)).toMatchObject(query);
  expect(canonicalServicesReturnPath(path)).toBe(path);
  params.set('frontendView', '//other.example/path');
  params.set('insightSource', 'invalid');
  expect(parseServicesQuery(params).frontendActivity).toBeUndefined();
  expect(parseServicesQuery(params).insightSource).toBeUndefined();
  expect(buildServicesPath({ ...scope, ...evidence })).toBe(buildServicesPath(scope));
});

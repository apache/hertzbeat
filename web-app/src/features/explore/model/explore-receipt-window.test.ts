/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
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
import { onboardingScopeFilter } from '@/shared/query-context/onboarding-scope';
import { exploreHandoffState, type ExploreQuery } from './explore-query';

it.each(['metrics', 'logs', 'traces'] as const)('retains absent optional dimensions in %s receipt windows', signal => {
  const scope = {
    serviceName: 'shop',
    intakeProfileId: 'server-direct',
    start: 1000,
    end: 2000,
    timeRange: 'last-30m' as const
  };
  const filter = onboardingScopeFilter(signal, scope);
  const query: ExploreQuery =
    signal === 'metrics' ? { ...scope, signal, metricFilter: filter } : { ...scope, signal, resourceFilter: filter };
  expect(exploreHandoffState(query)).toBe('scoped');
  expect(exploreHandoffState({ ...query, end: undefined })).toBe('invalid');
  expect(exploreHandoffState({ ...query, windowMode: 'preset' })).toBe('invalid');
  expect(exploreHandoffState({ ...query, serviceName: '' })).toBe('invalid');
  expect(exploreHandoffState({ ...query, serviceNamespace: 'other' })).toBe('invalid');
  expect(exploreHandoffState({ ...query, signal, metricFilter: '', resourceFilter: '' } as ExploreQuery)).toBe(
    'invalid'
  );
});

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

import { describe, it, expect } from 'vitest';
import { defaultEntityQuery } from './entity-view-model';
import { catalogObservationPlan, catalogObservationRow } from './entity-catalog-observations';

const time = { from: 1000, to: 61000 };
const url = new URLSearchParams('start=2000&end=3000&timeZone=Asia/Seoul&observedPage=3');
describe('catalog observations', () => {
  it('shares search and deployment filters while keeping page indexes independent', () => {
    expect(
      catalogObservationPlan(
        { ...defaultEntityQuery, pageIndex: 7, type: 'service', search: 'api', environment: 'prod' },
        url,
        time
      )
    ).toEqual({
      kind: 'ready',
      timeZone: 'Asia/Seoul',
      pageIndex: 3,
      scope: { start: 2000, end: 3000, search: 'api', environment: 'prod' }
    });
    expect(catalogObservationPlan(defaultEntityQuery, new URLSearchParams(), time)).toMatchObject({
      kind: 'ready',
      scope: { start: 1000, end: 61000 }
    });
  });
  it.each([
    'start=1000',
    'end=3000',
    'start=1000&end=1000',
    'start=1000&start=2000&end=3000',
    'start=1000&end=99999999',
    'timeZone=Not/Real',
    'start=1000&end=3000&timeZone='
  ])('does not widen invalid evidence %s', search => {
    expect(catalogObservationPlan(defaultEntityQuery, new URLSearchParams(search), time).kind).toBe('invalid');
  });
  it.each(['type', 'owner', 'status', 'lifecycle', 'tier', 'source', 'system'])(
    'does not claim to filter observed services by %s',
    key => {
      expect(catalogObservationPlan({ ...defaultEntityQuery, [key]: 'database' }, url, time).kind).toBe('hidden');
    }
  );
  it('keeps detached and conflicting deployments distinct and carries their exact coordinates', () => {
    const identity = {
      workspaceId: 'w',
      entityType: 'service' as const,
      entityId: null,
      serviceName: 'checkout',
      serviceNamespace: 'shop',
      deploymentEnvironment: 'prod'
    };
    const row = { identity, state: 'empty' as const, summary: null, entity: null };
    const plan = catalogObservationPlan(defaultEntityQuery, url, time);
    if (plan.kind !== 'ready') throw Error('Missing scope');
    const profile = {
      technology: null,
      application: null,
      team: null,
      health: 'degraded',
      healthSource: 'alert' as const,
      evaluatedAt: 2200
    };
    const result = catalogObservationRow({ ...row, profile, registrationDetached: true }, plan, '/entities');
    expect(result).toMatchObject({ profile, timeZone: 'Asia/Seoul' });
    expect(result.status).toBe('detached');
    expect(Object.fromEntries(new URL(result.path, 'https://example.test').searchParams)).toMatchObject({
      serviceName: 'checkout',
      serviceNamespace: 'shop',
      environment: 'prod',
      observed: 'true',
      start: '2000',
      end: '3000',
      timeZone: 'Asia/Seoul'
    });
    expect(catalogObservationRow({ ...row, registrationConflict: true }, plan, '/entities').status).toBe('conflict');
  });
});

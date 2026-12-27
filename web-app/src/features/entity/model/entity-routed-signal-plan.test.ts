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

import { it, expect } from 'vitest';
import { safeSignalPlan } from './entity-routed-signal-plan';
import type { EntityRecord } from './entity-contract';

it.each(['source=self&source=external', 'source=other', 'source='])(
  'rejects an ambiguous or invalid entity source %s',
  value => {
    const record = { id: 7, type: 'service' } as EntityRecord;
    const plan = (params: string) =>
      safeSignalPlan(record, { from: 1000, to: 2000 }, 'UTC', new URLSearchParams(params));
    expect(plan('source=external')).toBeDefined();
    expect(plan(value)).toBeUndefined();
  }
);

const entity = { id: 7, type: 'host' } as EntityRecord;
const globalWindow = { from: 1000, to: 2000 };
const planFromRoute = (search: string) => safeSignalPlan(entity, globalWindow, 'UTC', new URLSearchParams(search));

it('uses the linked evidence interval for all three signals even when the global clock differs', () => {
  const plan = planFromRoute('start=3000&end=4000&source=external&timeRange=last-30m');
  const explicit = { from: 3000, to: 4000 };
  expect(plan?.anchor.window).toEqual({ ...explicit, timeZone: 'UTC' });
  expect(plan?.logsQuery.timeWindow).toEqual(explicit);
  expect(plan?.tracesQuery.timeWindow).toEqual(explicit);
  expect(planFromRoute('source=external')?.logsQuery.timeWindow).toEqual(globalWindow);
});

it.each([
  'start=3000',
  'end=4000',
  'start=3000&end=2000',
  'start=1000&start=3000&end=4000',
  'start=1000&end=2000&end=4000',
  'deployment=observed&start=1000&end=2000'
])('does not broaden invalid evidence into the global entity signal query for %s', search =>
  expect(planFromRoute(search)).toBeUndefined()
);

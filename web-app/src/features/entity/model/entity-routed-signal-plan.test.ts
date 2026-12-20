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

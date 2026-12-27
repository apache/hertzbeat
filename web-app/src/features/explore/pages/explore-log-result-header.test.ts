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
import { DEFAULT_LOG_ANALYSIS, encodeLogAnalysis } from '@/platform/perses';
import { hasLogResultHeader } from './explore-log-result-header';

function ownsHeader(query: Record<string, unknown>, transactions?: object) {
  return hasLogResultHeader({
    query: { signal: 'logs', timeRange: 'last-30m', ...query },
    result: { kind: 'ready', signal: 'logs', window: { from: 1000, to: 3000 } },
    transactions
  } as unknown as Parameters<typeof hasLogResultHeader>[0]);
}

it('does not add a second facet toggle when grouped results have their own toolbar', () => {
  expect(ownsHeader({ logAggregation: 'transactions' }, { active: true, state: 'ready', data: { items: [] } })).toBe(
    true
  );
  expect(ownsHeader({ logAggregation: 'calculated' })).toBe(true);
  expect(ownsHeader({ logAggregation: 'patterns' })).toBe(true);
  const logAnalysis = encodeLogAnalysis({
    ...DEFAULT_LOG_ANALYSIS,
    representation: 'timeseries',
    comparison: { version: 1, search: 'status:error' }
  });
  expect(ownsHeader({ logAnalysis })).toBe(true);
});
it('retains a fallback only for an unhandled status or an invalid analysis', () => {
  expect(ownsHeader({ logAggregation: 'transactions' }, { active: true, state: 'loading' })).toBe(false);
  expect(ownsHeader({ logAggregation: 'transactions' }, { active: true, state: 'error' })).toBe(false);
  expect(ownsHeader({ logAnalysis: '{' })).toBe(false);
  expect(ownsHeader({ live: true })).toBe(false);
});

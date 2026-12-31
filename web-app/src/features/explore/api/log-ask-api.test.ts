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

import { expect, it, vi } from 'vitest';

import { apiMessagePost } from '@/core/http/api-message';
import { generateLogProposal } from './log-ask-api';

vi.mock('@/core/http/api-message', () => ({ apiMessagePost: vi.fn() }));

const scope = { start: '1100000', end: '2000000' };
const window = { preset: 'last-15m', start: 1_100_000, end: 2_000_000 };
const proposal = { state: 'ready_with_time', search: 'status:ERROR', matchedCount: 1, window };
const question = 'Show errors in the last 15 minutes';

it('accepts the approved bounds anchored at the selected end', async () => {
  vi.mocked(apiMessagePost).mockResolvedValue(proposal);
  await expect(generateLogProposal(scope, question, new AbortController().signal)).resolves.toEqual(proposal);
});

it.each([
  { ...window, start: window.start - 1 },
  { ...window, start: window.start + 1, end: window.end + 1 },
  { ...window, start: 200_000, preset: 'last-30m' },
  { ...window, preset: 'last-17m' }
])('rejects a conflicting response window %o', async invalid => {
  vi.mocked(apiMessagePost).mockResolvedValue({ ...proposal, window: invalid });
  await expect(generateLogProposal(scope, question, new AbortController().signal)).rejects.toThrow();
});

it('refuses an unannounced time change on a filter-only proposal', async () => {
  vi.mocked(apiMessagePost).mockResolvedValue({ ...proposal, state: 'ready' });
  await expect(generateLogProposal(scope, question, new AbortController().signal)).rejects.toThrow();
});

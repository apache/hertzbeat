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

import { describe, expect, it, vi } from 'vitest';
import { apiMessagePost } from '@/core/http/api-message';
import { estimateTags } from './metric-tag-policy-api';
import { tagProposal } from '../model/metric-tag-policy';

vi.mock('@/core/http/api-message', () => ({ apiMessagePost: vi.fn() }));
const all = { mode: 'all' as const, tags: [] };
const draft = tagProposal(['cpu'], { from: 1, to: 5 }, all);
function result(overrides = {}) {
  const measured = {
    state: 'ready',
    samples: 6,
    reported: 4,
    current: 3,
    proposed: 2,
    reportedTags: ['rack'],
    ...overrides
  };
  return {
    start: 1,
    end: 5,
    applicable: true,
    receipt: 'a'.repeat(64),
    rows: [{ metric: 'cpu', revision: 1, policy: all, previous: null, proposed: all, measured, editableTags: ['rack'] }]
  };
}
describe('metric tag estimates', () => {
  it('requires the selected names and exact preview window', async () => {
    vi.mocked(apiMessagePost).mockResolvedValue({ ...result(), end: 6 });
    await expect(estimateTags(draft)).rejects.toThrow();
    vi.mocked(apiMessagePost).mockResolvedValue(result());
    await expect(estimateTags({ ...draft, names: ['other'] })).rejects.toThrow();
  });
  it('rejects a projected count above the reported population or an unavailable count presented as zero', async () => {
    for (const bad of [{ proposed: 5 }, { state: 'ineligible', samples: 0 }]) {
      vi.mocked(apiMessagePost).mockResolvedValue(result(bad));
      await expect(estimateTags(draft)).rejects.toThrow();
    }
  });
  it('keeps a measured empty population distinct from unavailable metadata', async () => {
    const counts = { state: 'empty', samples: 0, reported: 0, proposed: 0, current: 0, reportedTags: [] };
    vi.mocked(apiMessagePost).mockResolvedValue(result(counts));
    expect((await estimateTags(draft)).rows[0]?.measured.samples).toBe(0);
  });
});

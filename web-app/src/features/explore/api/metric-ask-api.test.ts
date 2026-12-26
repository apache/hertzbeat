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
import { generateMetricProposal } from './metric-ask-api';

vi.mock('@/core/http/api-message', () => ({ apiMessagePost: vi.fn() }));

it('grounds a shifted row in its actual read window and keeps the display window intact', async () => {
  const scope = { start: 7_200_000, end: 8_400_000, serviceName: 'orders' };
  vi.mocked(apiMessagePost).mockResolvedValue({ state: 'empty' });
  const signal = new AbortController().signal;
  await generateMetricProposal(scope, { refId: 'a', metric: 'level', timeShiftSeconds: 3600 }, 'maximum level', signal);
  expect(apiMessagePost).toHaveBeenCalledWith(
    '/api/metrics/query-proposal?source=external',
    expect.objectContaining({
      scope: { start: 3_600_000, end: 4_800_000, serviceName: 'orders' }
    }),
    { signal }
  );
  expect(scope.start).toBe(7_200_000);
});

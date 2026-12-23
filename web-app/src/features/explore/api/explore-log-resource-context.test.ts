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

import { beforeEach, expect, it, vi } from 'vitest';
import { apiMessageGet } from '@/core/http/api-message';
import { loadLogResourceContext } from './explore-log-resource-context';

vi.mock('@/core/http/api-message', () => ({ apiMessageGet: vi.fn() }));

const window = { from: 1000, to: 2000 };
const signal = new AbortController().signal;
const row = {
  traceId: '11111111111111111111111111111111',
  spanId: '2222222222222222',
  name: 'page',
  service: 'storefront',
  timeUnixNano: '1500000000'
};
const data = {
  logRecordUid: 'event-7',
  workspaceId: 'orders',
  window: { start: 1000, end: 2000 },
  host: { id: '19', name: 'Edge' },
  browserSession: { id: 'browser-5', activities: [row], truncated: false },
  catalogUnavailable: false,
  sessionUnavailable: false
};
const api = vi.mocked(apiMessageGet);
const load = () => loadLogResourceContext('orders', 'event-7', window, 'self', signal);
beforeEach(() => api.mockReset());

it('requests only the selected UID, source and exact window with cancellation', async () => {
  api.mockResolvedValue(data);
  await expect(load()).resolves.toMatchObject(data);
  expect(api).toHaveBeenCalledWith('/api/logs/context/resources?logRecordUid=event-7&start=1000&end=2000&source=self', {
    signal
  });
});

it.each([{ workspaceId: 'peer' }, { logRecordUid: 'other' }, { window: { start: 1001, end: 2000 } }])(
  'rejects a response for another selection or workspace',
  async changed => {
    api.mockResolvedValue({ ...data, ...changed });
    await expect(load()).rejects.toThrow();
  }
);

it.each([[{ ...row, timeUnixNano: '2000000000' }], [row, row], [{ ...row, spanId: '0000000000000000' }]])(
  'rejects ambiguous, invalid or out-of-window activities',
  async (...activities) => {
    api.mockResolvedValue({ ...data, browserSession: { ...data.browserSession, activities } });
    await expect(load()).rejects.toThrow();
  }
);

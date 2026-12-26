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

import { beforeEach, expect, it, vi } from 'vitest';
import { apiMessageGet } from '@/core/http/api-message';
import { HertzBeatAlertEvents } from './dashboard-alert-events';

vi.mock('@/core/http/api-message', () => ({ apiMessageGet: vi.fn() }));
const read = vi.mocked(apiMessageGet);
const get = HertzBeatAlertEvents.getAnnotationData;
const context = { absoluteTimeRange: { start: new Date(1000), end: new Date(2000) }, variableState: {} } as Parameters<
  typeof get
>[1];
const event = { start: 1200, title: 'Latency' };
beforeEach(() => {
  read.mockReset();
});

it('uses the visible window and the authenticated API without forwarding dashboard metadata', async () => {
  const controller = new AbortController();
  read.mockResolvedValue({ events: [event], truncated: false });
  expect(await get({ scope: 'local', revision: 4 }, context, controller.signal)).toEqual([event]);
  expect(read).toHaveBeenCalledExactlyOnceWith('/api/signal/dashboard-alert-events?start=1000&end=2000', {
    signal: controller.signal
  });
});
it('marks truncated coverage and does not reuse old events on an empty refresh', async () => {
  read
    .mockResolvedValueOnce({ events: [event], truncated: true })
    .mockResolvedValueOnce({ events: [], truncated: false });
  expect(await get({}, context)).toEqual([{ ...event, tags: { coverage: 'first-200' } }]);
  expect(await get({}, context)).toEqual([]);
});
it('rejects invalid times and responses outside the supported cap', async () => {
  read
    .mockResolvedValueOnce({ events: [{ ...event, start: 0 }], truncated: false })
    .mockResolvedValueOnce({ events: Array.from({ length: 201 }, () => event), truncated: true });
  await expect(get({}, context)).rejects.toThrow();
  await expect(get({}, context)).rejects.toThrow();
});

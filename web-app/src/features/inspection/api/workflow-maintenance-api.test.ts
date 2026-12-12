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
import { deleteWorkflowRuns } from './workflow-maintenance-api';
vi.mock('@/core/http/api-message', () => ({ apiMessagePost: vi.fn(), apiMessageGet: vi.fn() }));
it('retains the request identity and exposes pending artifact cleanup', async () => {
  const id = '27885b38-fe87-45ca-8e46-3cd9aafefaa1';
  vi.mocked(apiMessagePost).mockResolvedValue({
    id,
    kind: 'RUNS',
    runIds: [id],
    checkpointIds: [],
    state: 'FILES_PENDING',
    stopSchedule: false
  });
  expect((await deleteWorkflowRuns(id, [id])).state).toBe('FILES_PENDING');
  expect(apiMessagePost).toHaveBeenCalledWith('/api/inspection-workflows/runs/delete', { requestId: id, runIds: [id] });
});
it('rejects unrecognized cleanup states instead of claiming completion', async () => {
  vi.mocked(apiMessagePost).mockResolvedValue({ state: 'OK' });
  await expect(deleteWorkflowRuns(crypto.randomUUID(), [])).rejects.toThrow();
});

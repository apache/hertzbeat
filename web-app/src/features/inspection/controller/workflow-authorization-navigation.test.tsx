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
import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useWorkflowWriteNavigation } from './use-workflow-write-navigation';
import { workflowAuthorizationSource } from '../model/workflow-authorization';
const navigate = vi.hoisted(() => vi.fn());
vi.mock('react-router-dom', () => ({
  useNavigate: () => navigate,
  useSearchParams: () => [new URLSearchParams(), vi.fn()]
}));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ setQueryData: vi.fn() }) }));
it('retains only the opaque recording reference across a new Flow Save without adding it to the URL', async () => {
  const sourceRecordingId = '11111111-1111-4111-8111-111111111111';
  const saved = { id: 'flow', name: 'Draft', draftVersion: 1, publishedVersion: 0, definitionJson: '{}' };
  const { result } = renderHook(() => useWorkflowWriteNavigation(false, vi.fn(), vi.fn()));
  await act(() => result.current({ saved, sourceRecordingId }));
  expect(navigate).toHaveBeenCalledWith('/inspections/flow/edit', {
    replace: true,
    state: { authorizationSourceRecordingId: sourceRecordingId }
  });
  expect(workflowAuthorizationSource(navigate.mock.calls[0]![1].state)).toBe(sourceRecordingId);
  expect(
    workflowAuthorizationSource({ authorizationSourceRecordingId: 'https://private.example/?token=secret' })
  ).toBeUndefined();
});

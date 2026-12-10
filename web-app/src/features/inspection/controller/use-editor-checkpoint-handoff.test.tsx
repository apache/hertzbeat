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
import { beforeEach, expect, it, vi } from 'vitest';
import { useEditorCheckpointHandoff } from './use-editor-checkpoint-handoff';
const fixtures = vi.hoisted(() => ({ modal: vi.fn(), navigate: vi.fn(), save: vi.fn(), cache: vi.fn() }));
vi.mock('antd', () => ({ App: { useApp: () => ({ modal: { confirm: fixtures.modal } }) } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('react-router-dom', () => ({ useNavigate: () => fixtures.navigate }));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ setQueryData: fixtures.cache }) }));
vi.mock('../api/editor-checkpoint-api', () => ({ saveEditorCheckpoint: fixtures.save }));
const options = () => ({
  checkpoint: undefined,
  draft: undefined,
  name: '',
  authoring: {
    instruction: 'Set readiness timeout to 30 seconds',
    model: 'language@1',
    vision: '',
    scope: 'unfinished'
  },
  workflow: { nodes: [{ id: 'unfinished', type: 'login', data: {} }], edges: [] },
  snapshotRef: { current: undefined },
  viewportRef: { current: () => ({ zoom: 0.8, scrollX: 10, scrollY: 20 }) }
});
beforeEach(() => {
  vi.clearAllMocks();
});
it('asks once, saves an incomplete canvas, then leaves with a recoverable return route', async () => {
  const saved = { id: '00000000-0000-4000-8000-000000000001', revision: 1 };
  fixtures.save.mockResolvedValue(saved);
  const { result } = renderHook(() => useEditorCheckpointHandoff(options()));
  act(() => {
    result.current.openCredentials('unfinished');
    result.current.openCredentials('unfinished');
  });
  expect(fixtures.modal).toHaveBeenCalledTimes(1);
  await act(async () => {
    await (fixtures.modal.mock.calls[0]![0] as { onOk: () => Promise<void> }).onOk();
  });
  expect(fixtures.save).toHaveBeenCalledWith(
    expect.objectContaining({
      content: expect.objectContaining({
        name: '',
        nodeId: 'unfinished',
        viewport: { zoom: 0.8, scrollX: 10, scrollY: 20 }
      })
    })
  );
  expect(fixtures.navigate.mock.calls[0]?.[0]).toBe(`/inspections/new?checkpoint=${saved.id}`);
  expect(fixtures.navigate.mock.calls[1]?.[0]).toContain('/settings/credentials?returnTo=');
  expect(result.current.leaving.current).toBe(true);
});
it('keeps the editor and its normal leave protection after a failed checkpoint', async () => {
  fixtures.save.mockRejectedValue(new Error('EDITOR_CHECKPOINT_CONFLICT'));
  const { result } = renderHook(() => useEditorCheckpointHandoff(options()));
  act(() => result.current.openCredentials('unfinished'));
  await act(async () => {
    await (fixtures.modal.mock.calls[0]![0] as { onOk: () => Promise<void> }).onOk();
  });
  expect(fixtures.navigate).not.toHaveBeenCalled();
  expect(result.current.leaving.current).toBe(false);
  expect(result.current.error).toBe('EDITOR_CHECKPOINT_CONFLICT');
});

it('uses the same checkpoint protection when opening login sessions', async () => {
  const saved = { id: '00000000-0000-4000-8000-000000000002', revision: 1 };
  fixtures.save.mockResolvedValue(saved);
  const { result } = renderHook(() => useEditorCheckpointHandoff(options()));
  act(() => result.current.openSessions('unfinished'));
  expect(fixtures.modal).toHaveBeenCalledWith(expect.objectContaining({ title: 'inspection.checkpoint.prompt' }));
  await act(async () => {
    await (fixtures.modal.mock.calls[0]![0] as { onOk: () => Promise<void> }).onOk();
  });
  expect(fixtures.navigate.mock.calls[1]?.[0]).toContain('/settings/browser-sessions?returnTo=');
  expect(fixtures.save).toHaveBeenCalledWith(
    expect.objectContaining({
      content: expect.objectContaining({ nodeId: 'unfinished', viewport: { zoom: 0.8, scrollX: 10, scrollY: 20 } })
    })
  );
});

it('stashes the current draft before entering the model center', async () => {
  fixtures.save.mockResolvedValue({ id: '00000000-0000-4000-8000-000000000003', revision: 1 });
  const { result } = renderHook(() => useEditorCheckpointHandoff(options()));
  act(() => result.current.openModels('unfinished'));
  await act(async () => {
    await (fixtures.modal.mock.calls[0]![0] as { onOk: () => Promise<void> }).onOk();
  });
  expect(fixtures.save).toHaveBeenCalledTimes(1);
  expect(fixtures.save).toHaveBeenCalledWith(
    expect.objectContaining({ content: expect.objectContaining({ authoring: options().authoring }) })
  );
  expect(fixtures.navigate.mock.calls[1]?.[0]).toContain('/models?returnTo=');
});

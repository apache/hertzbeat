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
import { loadEditorCheckpoint, saveEditorCheckpoint } from '../api/editor-checkpoint-api';
import { createEditorCheckpointWriter } from './editor-checkpoint-writer';

vi.mock('../api/editor-checkpoint-api', () => ({ loadEditorCheckpoint: vi.fn(), saveEditorCheckpoint: vi.fn() }));
beforeEach(() => vi.resetAllMocks());
const content = { name: 'Local draft', nodeId: '', canvas: { nodes: [], edges: [] } };
const previous = {
  id: '12345678-1234-4234-8234-123456789012',
  revision: 1,
  editorSessionId: '22345678-1234-4234-8234-123456789012',
  workflowId: null,
  baseDraftVersion: 0,
  editorJson: JSON.stringify(content),
  updatedAt: 0
};
const editorSessionId = '32345678-1234-4234-8234-123456789012';
const input = { previous, content, editorSessionId, baseDraftVersion: 0 };
const committed = { ...previous, revision: 2, editorSessionId };

it('reconciles a committed update whose response was lost without a second write', async () => {
  vi.mocked(saveEditorCheckpoint).mockRejectedValueOnce(new TypeError('Connection lost'));
  vi.mocked(loadEditorCheckpoint).mockResolvedValueOnce(committed);
  const write = createEditorCheckpointWriter();
  await expect(write(input)).resolves.toEqual(committed);
  expect(saveEditorCheckpoint).toHaveBeenCalledOnce();
  expect(loadEditorCheckpoint).toHaveBeenCalledWith(previous.id);
});

it('rechecks an uncertain update before saving newer local inputs with the confirmed revision', async () => {
  vi.mocked(saveEditorCheckpoint).mockRejectedValueOnce(new TypeError('Connection lost'));
  vi.mocked(loadEditorCheckpoint).mockRejectedValueOnce(new TypeError('Still offline'));
  const write = createEditorCheckpointWriter();
  await expect(write(input)).rejects.toThrow('EDITOR_CHECKPOINT_OUTCOME_UNKNOWN');
  const newer = { ...content, name: 'New local draft' };
  vi.mocked(loadEditorCheckpoint).mockResolvedValueOnce(committed);
  vi.mocked(saveEditorCheckpoint).mockResolvedValueOnce({
    ...committed,
    revision: 3,
    editorJson: JSON.stringify(newer)
  });
  await expect(write({ ...input, content: newer })).resolves.toEqual(expect.objectContaining({ revision: 3 }));
  expect(vi.mocked(saveEditorCheckpoint).mock.lastCall?.[0].previous).toEqual(committed);
});

it('rejects another editor revision while retaining the local content', async () => {
  vi.mocked(saveEditorCheckpoint).mockRejectedValueOnce(new TypeError('Connection lost'));
  vi.mocked(loadEditorCheckpoint).mockRejectedValueOnce(new TypeError('Still offline'));
  const write = createEditorCheckpointWriter();
  await expect(write(input)).rejects.toThrow('EDITOR_CHECKPOINT_OUTCOME_UNKNOWN');
  vi.mocked(loadEditorCheckpoint).mockResolvedValueOnce({ ...committed, editorSessionId: previous.editorSessionId });
  await expect(write(input)).rejects.toThrow('EDITOR_CHECKPOINT_CONFLICT');
  expect(saveEditorCheckpoint).toHaveBeenCalledOnce();
  expect(input.content).toEqual(content);
});

it('replays a lost first create with its frozen request key while transport remains unavailable', async () => {
  vi.mocked(saveEditorCheckpoint).mockRejectedValue(new TypeError('Connection lost'));
  const write = createEditorCheckpointWriter();
  const fresh = { ...input, previous: undefined };
  await expect(write(fresh)).rejects.toThrow('EDITOR_CHECKPOINT_CREATE_UNCERTAIN');
  await expect(write(fresh)).rejects.toThrow('EDITOR_CHECKPOINT_CREATE_UNCERTAIN');
  expect(saveEditorCheckpoint).toHaveBeenCalledTimes(2);
  expect(vi.mocked(saveEditorCheckpoint).mock.calls[1]![0]).toEqual(vi.mocked(saveEditorCheckpoint).mock.calls[0]![0]);
  expect(loadEditorCheckpoint).not.toHaveBeenCalled();
});

it('does not retry an update while its original revision cannot prove the write settled', async () => {
  vi.mocked(saveEditorCheckpoint).mockRejectedValueOnce(new TypeError('Response lost'));
  vi.mocked(loadEditorCheckpoint).mockResolvedValue(previous);
  const write = createEditorCheckpointWriter();
  await expect(write(input)).rejects.toThrow('EDITOR_CHECKPOINT_OUTCOME_UNKNOWN');
  await expect(write(input)).rejects.toThrow('EDITOR_CHECKPOINT_OUTCOME_UNKNOWN');
  expect(saveEditorCheckpoint).toHaveBeenCalledOnce();
  expect(loadEditorCheckpoint).toHaveBeenCalledTimes(2);
});

it('allows a new explicit attempt after a definitive validation rejection', async () => {
  vi.mocked(saveEditorCheckpoint).mockRejectedValueOnce(new Error('INVALID_EDITOR_CHECKPOINT'));
  const write = createEditorCheckpointWriter();
  const fresh = { ...input, previous: undefined };
  await expect(write(fresh)).rejects.toThrow('INVALID_EDITOR_CHECKPOINT');
  expect(write.unresolved()).toBe(false);
  vi.mocked(saveEditorCheckpoint).mockResolvedValueOnce(committed);
  await expect(write(fresh)).resolves.toEqual(committed);
  expect(saveEditorCheckpoint).toHaveBeenCalledTimes(2);
  expect(loadEditorCheckpoint).not.toHaveBeenCalled();
});

it('keeps a lost create unresolved across explicit retries in the same editor', async () => {
  vi.mocked(saveEditorCheckpoint).mockRejectedValue(new TypeError('Response lost'));
  const write = createEditorCheckpointWriter();
  expect(write.unresolved()).toBe(false);
  await expect(write({ ...input, previous: undefined })).rejects.toThrow('EDITOR_CHECKPOINT_CREATE_UNCERTAIN');
  expect(write.unresolved()).toBe(true);
  await expect(write({ ...input, previous: undefined })).rejects.toThrow('EDITOR_CHECKPOINT_CREATE_UNCERTAIN');
  expect(write.unresolved()).toBe(true);
  expect(saveEditorCheckpoint).toHaveBeenCalledTimes(2);
  expect(vi.mocked(saveEditorCheckpoint).mock.calls[1]![0]).toEqual(vi.mocked(saveEditorCheckpoint).mock.calls[0]![0]);
});

it('clears unresolved state only after reading its exact committed receipt', async () => {
  vi.mocked(saveEditorCheckpoint).mockRejectedValueOnce(new TypeError('Response lost'));
  vi.mocked(loadEditorCheckpoint).mockResolvedValueOnce(previous);
  const write = createEditorCheckpointWriter();
  await expect(write(input)).rejects.toThrow('EDITOR_CHECKPOINT_OUTCOME_UNKNOWN');
  expect(write.unresolved()).toBe(true);
  vi.mocked(loadEditorCheckpoint).mockResolvedValueOnce(committed);
  await expect(write(input)).resolves.toEqual(committed);
  expect(write.unresolved()).toBe(false);
  expect(saveEditorCheckpoint).toHaveBeenCalledOnce();
});

it('retains the reconciled revision even when a newer edit is rejected', async () => {
  vi.mocked(saveEditorCheckpoint).mockRejectedValueOnce(new TypeError('Response lost'));
  vi.mocked(loadEditorCheckpoint).mockRejectedValueOnce(new TypeError('Offline'));
  const write = createEditorCheckpointWriter();
  await expect(write(input)).rejects.toThrow('EDITOR_CHECKPOINT_OUTCOME_UNKNOWN');
  vi.mocked(loadEditorCheckpoint).mockResolvedValueOnce(committed);
  vi.mocked(saveEditorCheckpoint).mockRejectedValueOnce(new Error('INVALID_EDITOR_CHECKPOINT'));
  await expect(write({ ...input, content: { ...content, name: 'Rejected edit' } })).rejects.toThrow(
    'INVALID_EDITOR_CHECKPOINT'
  );
  vi.mocked(saveEditorCheckpoint).mockResolvedValueOnce({ ...committed, revision: 3 });
  await write(input);
  expect(vi.mocked(saveEditorCheckpoint).mock.lastCall?.[0].previous).toEqual(committed);
});

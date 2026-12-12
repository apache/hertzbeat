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
import { apiMessagePostWithErrorEnvelope } from '@/core/http/api-message';
import { saveEditorCheckpoint } from './editor-checkpoint-api';

vi.mock('@/core/http/api-message', () => ({ apiMessageGet: vi.fn(), apiMessagePostWithErrorEnvelope: vi.fn() }));
const id = '12345678-1234-4234-8234-123456789012';
const key = '22345678-1234-4234-8234-123456789012';
const content = { name: 'Submitted draft', canvas: { nodes: [], edges: [] }, nodeId: '' };
const previous = {
  id,
  revision: 1,
  editorSessionId: id,
  workflowId: null,
  baseDraftVersion: 0,
  editorJson: JSON.stringify(content),
  updatedAt: 1
};
beforeEach(() => {
  vi.mocked(apiMessagePostWithErrorEnvelope).mockReset().mockResolvedValue(previous);
});
it('forwards the caller-owned create key while retaining the exact serialized editor content', async () => {
  await saveEditorCheckpoint({ content, editorSessionId: id, baseDraftVersion: 0, createRequestId: key });
  expect(apiMessagePostWithErrorEnvelope).toHaveBeenCalledExactlyOnceWith('/api/inspection-editor-checkpoints', {
    id: null,
    expectedRevision: 0,
    expectedEditorSessionId: null,
    editorSessionId: id,
    workflowId: null,
    baseDraftVersion: 0,
    editorJson: JSON.stringify(content),
    createRequestId: key
  });
});
it('rejects a missing create key before any HTTP request', async () => {
  await expect(saveEditorCheckpoint({ content, editorSessionId: id, baseDraftVersion: 0 })).rejects.toThrow(
    'INVALID_EDITOR_CHECKPOINT_CREATE_REQUEST_ID'
  );
  expect(apiMessagePostWithErrorEnvelope).not.toHaveBeenCalled();
});
it('sends a null create key on CAS updates without changing their revision or session predicates', async () => {
  await saveEditorCheckpoint({ content, previous, editorSessionId: id, baseDraftVersion: 0 });
  expect(apiMessagePostWithErrorEnvelope).toHaveBeenCalledWith(
    '/api/inspection-editor-checkpoints',
    expect.objectContaining({
      id,
      expectedRevision: 1,
      expectedEditorSessionId: id,
      createRequestId: null,
      editorJson: JSON.stringify(content)
    })
  );
});

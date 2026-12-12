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
import { describe, expect, it, vi } from 'vitest';
import { executeWorkflow, loadWorkflowArtifact, loadWorkflowVersion } from './workflow-api';
import { apiMessageGet, apiMessagePostWithErrorEnvelope } from '@/core/http/api-message';
import { apiFetch } from '@/core/http/http-client';
vi.mock('@/core/http/api-message', () => ({ apiMessagePostWithErrorEnvelope: vi.fn(), apiMessageGet: vi.fn() }));
vi.mock('@/core/http/http-client', () => ({ apiFetch: vi.fn() }));
describe('workflow execution responses', () => {
  it('loads the requested child release instead of the mutable latest draft', async () => {
    vi.mocked(apiMessageGet).mockResolvedValue({
      reference: 'child@2',
      workflowId: 'child',
      version: 2,
      name: 'Child',
      snapshotJson: '{}',
      createdAt: 1
    });
    await loadWorkflowVersion('child@2');
    expect(apiMessageGet).toHaveBeenCalledWith('/api/inspection-workflows/versions/child%402');
  });
  it('accepts a queued run before outputs and terminal times exist', async () => {
    const id = '27885b38-fe87-45ca-8e46-3cd9aafefaa1';
    vi.mocked(apiMessagePostWithErrorEnvelope).mockResolvedValue({
      id,
      workflowId: id,
      workflowRef: `${id}@1`,
      status: 'QUEUED',
      snapshotJson: '{}',
      inputsJson: '{}',
      timeoutMs: 60000,
      outputsJson: null,
      errorCode: null,
      processCleaned: false,
      cancelRequested: false,
      createdAt: 100,
      startedAt: null,
      finishedAt: null
    });
    expect((await executeWorkflow(`${id}@1`, {}, 60000)).status).toBe('QUEUED');
  });
  it('uses an authenticated API path without a static-file suffix', async () => {
    vi.mocked(apiFetch).mockResolvedValue(new Response('test image'));
    await loadWorkflowArtifact('run-id', 'image.png');
    expect(apiFetch).toHaveBeenCalledWith('/api/inspection-workflows/runs/run-id/artifact?file=image.png');
  });
});

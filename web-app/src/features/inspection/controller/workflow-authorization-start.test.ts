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
import { ApiMessageError } from '@/core/http/api-message';
import { beforeEach, expect, it, vi } from 'vitest';
import { startDraftTrial } from './workflow-draft-trial';
import { createDefaultPlanWorkflow } from '../flowgram/workflow';
import { compileGraphDefinition } from '../flowgram/graph-definition';
import { readCheckpoint, type EditorCheckpoint } from '../model/editor-checkpoint';
const api = vi.hoisted(() => ({ load: vi.fn(), trial: vi.fn() }));
vi.mock('../api/workflow-api', () => ({ loadWorkflowRun: api.load, trialWorkflow: api.trial }));
function checkpoint(login?: Record<string, unknown>): EditorCheckpoint {
  const canvas = createDefaultPlanWorkflow();
  const ready = canvas.nodes.find(node => node.type === 'pageReady')!;
  ready.data = { ...ready.data, readyText: 'Loaded' };
  if (login) {
    canvas.nodes.find(node => node.type === 'openPage')!.data!.targetUrl = 'https://site.invalid';
    canvas.nodes.find(node => node.type === 'naturalCheck')!.data = {
      assertionMode: 'assertText',
      assertText: 'Loaded'
    };
    const edge = canvas.edges.find(item => item.sourceNodeID === 'plan-login')!;
    canvas.nodes.push({ id: 'login', type: 'signIn', data: login });
    canvas.edges.push({ sourceNodeID: 'login', targetNodeID: edge.targetNodeID });
    edge.targetNodeID = 'login';
  }
  return {
    id: '11111111-1111-4111-8111-111111111111',
    revision: 1,
    editorSessionId: '22222222-2222-4222-8222-222222222222',
    workflowId: null,
    baseDraftVersion: 0,
    updatedAt: 1,
    editorJson: JSON.stringify({ name: 'Frozen', canvas, nodeId: '' })
  };
}
function recovery(saved: EditorCheckpoint, pending = false) {
  return {
    pending: pending ? saved : undefined,
    createCheckpoint: vi.fn().mockResolvedValue(saved),
    prepared: vi.fn(),
    clear: vi.fn(),
    unresolved: () => false
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  api.trial.mockResolvedValue({ id: 'run' });
  api.load.mockRejectedValue(new ApiMessageError('Not found', { status: 404 }));
});
it.each([
  { credentialRef: 'cred:fixture@1', loginMode: 'ai', readyText: 'Welcome' },
  { credentialRef: 'legacy-login' }
])('rejects a model-dependent login before writing a checkpoint or starting authorization (%#)', async data => {
  const saved = checkpoint(data);
  const { name, canvas } = readCheckpoint(saved);
  const state = recovery(saved);
  const review = vi.fn();
  await expect(startDraftTrial(name, canvas, undefined, undefined, undefined, state, review)).rejects.toThrow(
    'MODEL_PROFILE_REQUIRED'
  );
  expect(state.createCheckpoint).not.toHaveBeenCalled();
  expect(review).not.toHaveBeenCalled();
  expect(api.trial).not.toHaveBeenCalled();
});

it.each([
  { sessionRef: 'saved-session', credentialRef: 'cred:linked@1', loginMode: 'ai' },
  {
    credentialRef: 'cred:fixture@1',
    loginMode: 'manual',
    usernameLabel: 'Account',
    passwordLabel: 'Password',
    submitLabel: 'Sign in',
    readyText: 'Welcome'
  }
])('reviews and submits a fresh deterministic login trial without a model (%#)', async fields => {
  const saved = checkpoint(fields);
  const { name, canvas } = readCheckpoint(saved);
  const review = vi.fn().mockResolvedValue('review');
  await startDraftTrial(name, canvas, undefined, undefined, undefined, recovery(saved), review);
  const definition = api.trial.mock.lastCall![1] as ReturnType<typeof compileGraphDefinition>;
  expect(review).toHaveBeenCalledWith(expect.objectContaining({ definitionJson: JSON.stringify(definition) }));
  expect(definition.graph.nodes.some(n => 'capability' in n.data || 'modelProfile' in n.data)).toBe(false);
  expect(api.trial.mock.lastCall!.slice(-2)).toEqual([saved.id, 'review']);
});
it('cancel before first admission clears only local recovery and never sends a trial', async () => {
  const saved = checkpoint(),
    content = readCheckpoint(saved, { migrateBudget: false }),
    state = recovery(saved);
  await expect(
    startDraftTrial(content.name, content.canvas, undefined, undefined, undefined, state, () =>
      Promise.resolve(undefined)
    )
  ).rejects.toThrow('BROWSER_TARGET_START_CANCELLED');
  expect(api.trial).not.toHaveBeenCalled();
  expect(state.prepared).not.toHaveBeenCalled();
  expect(state.clear).toHaveBeenCalledOnce();
});
it('cancel while recovering an earlier uncertain admission preserves its frozen identity', async () => {
  const saved = checkpoint(),
    content = readCheckpoint(saved, { migrateBudget: false }),
    state = recovery(saved, true);
  await expect(
    startDraftTrial('Later edits', content.canvas, undefined, undefined, undefined, state, () =>
      Promise.resolve(undefined)
    )
  ).rejects.toThrow('BROWSER_TARGET_START_CANCELLED');
  expect(api.trial).not.toHaveBeenCalled();
  expect(state.clear).not.toHaveBeenCalled();
});
it('already-admitted replay resolves before requesting another start review or admission', async () => {
  const saved = checkpoint(),
    content = readCheckpoint(saved, { migrateBudget: false }),
    review = vi.fn();
  api.load.mockResolvedValue({ id: saved.id });
  expect(
    (
      await startDraftTrial(
        'Later edits',
        content.canvas,
        undefined,
        undefined,
        undefined,
        recovery(saved, true),
        review
      )
    ).run.id
  ).toBe(saved.id);
  expect(review).not.toHaveBeenCalled();
  expect(api.trial).not.toHaveBeenCalled();
});
it('fresh review for an unadmitted retry uses the frozen definition/inputs and same client request ID', async () => {
  const saved = checkpoint(),
    content = readCheckpoint(saved, { migrateBudget: false }),
    reviewId = '33333333-3333-4333-8333-333333333333';
  const review = vi.fn().mockResolvedValue(reviewId);
  await startDraftTrial(
    'Later edits',
    { nodes: [], edges: [] },
    undefined,
    undefined,
    undefined,
    recovery(saved, true),
    review
  );
  const definition = compileGraphDefinition(content.canvas);
  expect(review).toHaveBeenCalledWith({
    workflowId: null,
    expectedDraftVersion: 0,
    definitionJson: JSON.stringify(definition),
    inputsJson: JSON.stringify(definition.graph.defaultInputs)
  });
  expect(api.trial.mock.calls[0]![5]).toBe(saved.id);
  expect(api.trial.mock.calls[0]![6]).toBe(reviewId);
});

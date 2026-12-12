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
import { expect, it } from 'vitest';
import { parseRecordingDraft, parseRecordingRecovery } from './recording-workspace-api';

const recording = {
  sourceCheckpointId: '11111111-1111-4111-8111-111111111111',
  sourceRevision: 1,
  runId: '22222222-2222-4222-8222-222222222222',
  scope: 'root',
  phase: 'review',
  targetNodeId: 'check',
  steps: [{ type: 'input', target: 'Search', value: 'fixture', locator: { kind: 'label', name: 'Search' } }],
  captureSteps: []
};
it('parses durable ordinary steps and rejects writer identities, images and private inputs', () => {
  const wire = {
    id: recording.runId,
    revision: 1,
    workflowId: null,
    baseDraftVersion: 0,
    updatedAt: 1,
    editorJson: JSON.stringify({ name: 'Fixture', nodeId: '', canvas: { nodes: [], edges: [] }, recording })
  };
  expect(parseRecordingDraft(wire).content.recording.steps).toEqual(recording.steps);
  expect(() => parseRecordingDraft({ ...wire, editorSessionId: 'hidden' })).toThrow();
  expect(() =>
    parseRecordingDraft({
      ...wire,
      editorJson: JSON.stringify({
        name: 'Fixture',
        nodeId: '',
        canvas: { nodes: [], edges: [] },
        recording: { ...recording, image: 'not-progress' }
      })
    })
  ).toThrow();
  expect(() =>
    parseRecordingRecovery({
      revision: 1,
      steps: [
        { type: 'input', target: 'Password', value: 'private-fixture', locator: { kind: 'label', name: 'Password' } }
      ],
      targetNodeId: 'check',
      scope: 'root'
    })
  ).toThrow();
  expect(() =>
    parseRecordingRecovery({ revision: 1, steps: [], targetNodeId: '', scope: '', clientId: 'hidden' })
  ).toThrow();
});

it('retains control parameters and nested frame paths in durable drafts and recovery branches', () => {
  const frames = [
    { kind: 'id', name: 'embedded' },
    { kind: 'title', name: 'Checkout' }
  ];
  const locator = { kind: 'testId', name: 'Control', frames };
  const steps = [
    { type: 'select', target: 'Control', locator, value: 'second' },
    { type: 'check', target: 'Control', locator, checked: false },
    { type: 'scroll', target: 'Page', locator: { kind: 'page', name: 'Page', frames }, x: 0, y: 325.5 },
    { type: 'dragdrop', target: 'Control', locator, destination: { kind: 'id', name: 'Drop zone', frames } }
  ];
  const wire = {
    id: recording.runId,
    revision: 1,
    workflowId: null,
    baseDraftVersion: 0,
    updatedAt: 1,
    editorJson: JSON.stringify({
      name: 'Fixture',
      nodeId: '',
      canvas: { nodes: [], edges: [] },
      recording: { ...recording, steps, captureSteps: steps }
    })
  };
  expect(parseRecordingDraft(wire).content.recording).toMatchObject({ steps, captureSteps: steps });
  const recovery = {
    revision: 1,
    steps,
    targetNodeId: 'check',
    scope: 'root',
    outcomeUnknown: true,
    pendingStep: steps[3]
  };
  expect(parseRecordingRecovery(JSON.parse(JSON.stringify(recovery)))).toEqual(recovery);
  expect(() => parseRecordingRecovery({ ...recovery, pendingStep: { ...steps[3], unsupported: true } })).toThrow();
});

it('accepts only bounded authentication position and saved-session metadata without private browser state', () => {
  const authentication = { state: 'complete', afterStep: 1 };
  const wire = (value: unknown) => ({
    id: recording.runId,
    revision: 1,
    workflowId: null,
    baseDraftVersion: 0,
    updatedAt: 1,
    editorJson: JSON.stringify({
      name: 'Fixture',
      nodeId: '',
      canvas: { nodes: [], edges: [] },
      recording: { ...recording, authentication: value }
    })
  });
  expect(parseRecordingDraft(wire(authentication)).content.recording.authentication).toEqual(authentication);
  for (const invalid of [
    { ...authentication, afterStep: -1 },
    { ...authentication, afterStep: 12 },
    { ...authentication, afterStep: 2 },
    { ...authentication, url: 'https://identity.invalid/callback?code=synthetic-code' },
    { ...authentication, storageState: { cookies: [], origins: [] } },
    { ...authentication, state: 'authenticated' }
  ])
    expect(() => parseRecordingDraft(wire(invalid))).toThrow();
});

it('preserves the server-owned origin-aware latch without requiring it on legacy drafts', () => {
  const wire = (originAware?: unknown) => ({
    id: recording.runId,
    revision: 1,
    workflowId: null,
    baseDraftVersion: 0,
    updatedAt: 1,
    editorJson: JSON.stringify({
      name: 'Fixture',
      nodeId: '',
      canvas: { nodes: [], edges: [] },
      recording: { ...recording, originAware }
    })
  });
  expect(parseRecordingDraft(wire(true)).content.recording.originAware).toBe(true);
  const cleared = wire(true);
  const content = JSON.parse(cleared.editorJson);
  content.recording.steps = [];
  content.recording.captureSteps = [];
  cleared.editorJson = JSON.stringify(content);
  expect(parseRecordingDraft(cleared).content.recording.originAware).toBe(true);
  expect(parseRecordingDraft(wire()).content.recording.originAware).toBeUndefined();
  expect(() => parseRecordingDraft(wire('true'))).toThrow();
});

it('accepts only server baseline profile enum without losing it', () => {
  const wire = (sourceReplayProfile: unknown) => ({
    id: recording.runId,
    revision: 1,
    workflowId: null,
    baseDraftVersion: 0,
    updatedAt: 1,
    editorJson: JSON.stringify({
      name: 'Fixture',
      nodeId: '',
      canvas: { nodes: [], edges: [] },
      recording: { ...recording, sourceReplayProfile }
    })
  });
  expect(parseRecordingDraft(wire('strict')).content.recording.sourceReplayProfile).toBe('strict');
  expect(() => parseRecordingDraft(wire('unknown'))).toThrow();
});

it('retains observed authentication activity when reopening a durable draft', () => {
  const authentication = { afterStep: 0, state: 'pending', actions: ['username', 'password', 'submit'] };
  const draft = parseRecordingDraft({
    id: recording.runId,
    revision: 1,
    workflowId: null,
    baseDraftVersion: 0,
    updatedAt: 1,
    editorJson: JSON.stringify({
      name: 'Fixture',
      nodeId: '',
      canvas: { nodes: [], edges: [] },
      recording: { ...recording, authentication }
    })
  });
  expect(draft.content.recording.authentication).toEqual(authentication);
});

it('accepts historical and reviewed recording documents, with optional status only for requests', () => {
  const parse = (assertion?: unknown) =>
    parseRecordingDraft({
      id: recording.runId,
      revision: 2,
      workflowId: null,
      baseDraftVersion: 0,
      updatedAt: 1,
      editorJson: JSON.stringify({
        name: 'Fixture',
        nodeId: '',
        canvas: { nodes: [], edges: [] },
        recording: { ...recording, reviewAssertion: assertion }
      })
    }).content.recording.reviewAssertion;
  expect(parse()).toBeUndefined();
  const request = { type: 'assertRequest', target: '/checkout', value: '304' };
  expect(parse(request)).toEqual(request);
  for (const invalid of [
    { ...request, target: 'https://site.invalid/checkout' },
    { ...request, value: '20' },
    { ...request, type: 'assertText' },
    { ...request, targetNodeId: 'other' },
    { ...request, target: ' ' }
  ])
    expect(() => parse(invalid)).toThrow();
});

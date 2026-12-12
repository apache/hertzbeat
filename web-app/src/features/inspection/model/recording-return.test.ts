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
import { prepareRecordingReturn } from './recording-return';
import type { RecordingDraft } from './recording-workspace';
import { compileGraphDefinition } from '../flowgram/graph-definition';
const base = {
  name: 'Fixture',
  canvas: {
    nodes: [
      {
        id: 'open',
        type: 'openPage',
        data: { targetUrl: 'http://127.0.0.1:8080' },
        meta: { position: { x: 80, y: 120 } }
      },
      { id: 'ready', type: 'pageReady', data: { readyText: 'Ready' } },
      { id: 'check', type: 'naturalCheck', data: { prompt: 'Expected fixture', modelProfile: 'fixture' } }
    ],
    edges: [
      { sourceNodeID: 'open', targetNodeID: 'ready' },
      { sourceNodeID: 'ready', targetNodeID: 'check' }
    ]
  }
};
const candidate: RecordingDraft = {
  id: 'draft',
  revision: 4,
  workflowId: null,
  baseDraftVersion: 2,
  updatedAt: 1,
  content: {
    ...base,
    nodeId: '',
    recording: {
      sourceCheckpointId: 'source',
      sourceRevision: 1,
      runId: 'run',
      scope: 'root',
      phase: 'returned',
      steps: [{ type: 'tap', target: 'Apply' }],
      captureSteps: [],
      targetNodeId: 'check',
      returnId: 'receipt'
    }
  }
};
it('prepares one deterministic import and preserves node parameters and positions', () => {
  const result = prepareRecordingReturn(candidate, base, 2);
  expect(result.after.canvas.nodes.find(node => node.id === 'open')).toEqual(base.canvas.nodes[0]);
  expect(result.after.canvas.nodes.find(node => node.id === 'recording-receipt')?.type).toBe('stepGroup');
  expect(() => prepareRecordingReturn(candidate, result.after, 2)).toThrow();
});
it('rejects changed content, saved versions and incomplete capture before any mutation', () => {
  expect(() => prepareRecordingReturn(candidate, base, 3)).toThrow();
  expect(() => prepareRecordingReturn(candidate, { ...base, name: 'Changed' }, 2)).toThrow();
  expect(() =>
    prepareRecordingReturn(
      {
        ...candidate,
        content: { ...candidate.content, recording: { ...candidate.content.recording, phase: 'recording' } }
      },
      base,
      2
    )
  ).toThrow();
  expect(base.canvas.nodes).toHaveLength(3);
});

function returnedTextCheck() {
  const returned = structuredClone(candidate);
  const check = returned.content.canvas.nodes.find(node => node.id === 'check')!;
  check.data = { title: 'Receipt title', assertionMode: 'assertText', assertText: '' };
  returned.content.recording.steps = [
    {
      type: 'tap',
      target: 'Add',
      locator: { kind: 'role', role: 'button', name: 'Add' },
      sourceOrigin: 'http://127.0.0.1:8080'
    }
  ];
  returned.content.recording.sourceReplayProfile = 'strict';
  return returned;
}

it('can import a reviewed recording before the operator supplies visible text', () => {
  const returned = returnedTextCheck();
  const source = structuredClone(returned.content);
  expect(() => prepareRecordingReturn(returned, source, 2)).toThrow('inspection.recorder.draftOnly');
  returned.content.canvas.nodes[0]!.data!.replayProfile = 'authorized-site-v1';
  const { after } = prepareRecordingReturn(returned, source, 2);
  expect(after.canvas.nodes.find(node => node.id === 'check')).toEqual(source.canvas.nodes[2]);
  expect(after.canvas.nodes.find(node => node.id === 'recording-receipt')?.data?.operations).toHaveLength(1);
  expect(() => compileGraphDefinition(after.canvas)).toThrow('INVALID_ASSERTION_TARGET');
});

it('preserves the selected request and rejects a conflicting check edited after recording began', () => {
  const returned = returnedTextCheck();
  returned.content.canvas.nodes[2]!.data = {
    assertionMode: 'assertRequest',
    assertRequest: '/cart',
    assertRequestStatus: '204'
  };
  const source = structuredClone(returned.content);
  returned.content.canvas.nodes[0]!.data!.replayProfile = 'authorized-site-v1';
  const { after } = prepareRecordingReturn(returned, source, 2);
  expect(after.canvas.nodes[2]).toEqual(source.canvas.nodes[2]);
  source.canvas.nodes[2]!.data!.assertRequestStatus = '200';
  expect(() => prepareRecordingReturn(returned, source, 2)).toThrow('inspection.authoring.conflict');
  expect(source.canvas.nodes[2]!.data!.assertRequestStatus).toBe('200');
});

it('still checks the rest of the graph when importing into an unfinished assertion', () => {
  const returned = returnedTextCheck();
  returned.content.canvas.nodes.push({ id: 'unsupported', type: 'unknown' });
  returned.content.canvas.edges.push({ sourceNodeID: 'check', targetNodeID: 'unsupported' });
  const source = structuredClone(returned.content);
  returned.content.canvas.nodes[0]!.data!.replayProfile = 'authorized-site-v1';
  expect(() => prepareRecordingReturn(returned, source, 2)).toThrow('NODE_NOT_ALLOWED');
});

it('rejects malformed authored text during import', () => {
  const returned = returnedTextCheck();
  returned.content.canvas.nodes[2]!.data!.assertText = 'Two\nlines';
  const source = structuredClone(returned.content);
  returned.content.canvas.nodes[0]!.data!.replayProfile = 'authorized-site-v1';
  expect(() => prepareRecordingReturn(returned, source, 2)).toThrow('INVALID_ASSERTION_TARGET');
});

const sessionId = '55555555-5555-4555-8555-555555555555';
function authenticationCandidate(saved = true): RecordingDraft {
  return {
    ...candidate,
    content: {
      ...candidate.content,
      recording: {
        ...candidate.content.recording,
        steps: [
          { type: 'tap', target: 'Sign in' },
          { type: 'tap', target: 'Inspect', locator: { kind: 'role', role: 'button', name: 'Inspect' } }
        ],
        authentication: {
          state: 'complete',
          afterStep: 1,
          ...(saved
            ? {
                sessionId,
                sessionGeneration: 1,
                sessionRequestId: '66666666-6666-4666-8666-666666666666',
                sessionName: 'Fixture authenticated session',
                readyText: 'Authenticated workspace'
              }
            : {})
        }
      }
    }
  };
}

it('imports only the authenticated business suffix and binds the existing login phase to the saved target session', () => {
  const authenticated = authenticationCandidate();
  const result = prepareRecordingReturn(authenticated, base, 2);
  const group = result.after.canvas.nodes.find(node => node.id === 'recording-receipt');
  expect(group?.data).toMatchObject({ operations: [{ kind: 'tap', target: 'Inspect' }] });
  const login = result.after.canvas.nodes.find(node => node.type === 'signIn');
  expect(login?.data).toMatchObject({ sessionRef: sessionId, credentialRef: '', modelProfile: '' });
  const loginEdge = result.after.canvas.edges.find(edge => edge.targetNodeID === login?.id);
  const readyEdge = result.after.canvas.edges.find(edge => edge.targetNodeID === 'ready');
  expect(loginEdge?.sourceNodeID).toBe('open');
  expect(readyEdge?.sourceNodeID).toBe(login?.id);
  const { nodes } = compileGraphDefinition(result.after.canvas).graph;
  const open = nodes.find(node => node.data.action === 'browserOpen')!.data.parameters;
  expect(open).toMatchObject({
    url: 'http://127.0.0.1:8080',
    sessionRef: sessionId,
    credentialRef: '',
    credentialBindingRef: ''
  });
  expect(open).not.toHaveProperty('login');
  const loginAction = nodes.find(node => node.data.action === 'browserLogin')!.data;
  expect(loginAction).not.toHaveProperty('modelProfile');
  expect(loginAction).not.toHaveProperty('capability');
  expect(nodes.find(node => node.id === 'check')?.data).toMatchObject({
    capability: 'VISION',
    modelProfile: 'fixture'
  });
  expect(authenticated.content.recording.steps).toHaveLength(2);
  expect(base.canvas.nodes).toHaveLength(3);
});

it('rejects an unresolved authentication boundary before changing the source flow', () => {
  expect(() => prepareRecordingReturn(authenticationCandidate(false), base, 2)).toThrow();
  const pending = authenticationCandidate();
  pending.content.recording.authentication!.state = 'pending';
  expect(() => prepareRecordingReturn(pending, base, 2)).toThrow();
  const empty = authenticationCandidate();
  empty.content.recording.authentication!.afterStep = 2;
  expect(() => prepareRecordingReturn(empty, base, 2)).toThrow();
  expect(base.canvas.nodes).toHaveLength(3);
});

function existingLoginCandidate(indirect: boolean): RecordingDraft {
  const value = structuredClone(authenticationCandidate());
  value.content.canvas.nodes.push({
    id: 'login',
    type: 'signIn',
    data: { credentialRef: 'fixture-credential', modelProfile: 'login-vision' }
  });
  value.content.canvas.edges = [
    { sourceNodeID: 'open', targetNodeID: indirect ? 'preflight' : 'login' },
    ...(indirect ? [{ sourceNodeID: 'preflight', targetNodeID: 'login' }] : []),
    { sourceNodeID: 'login', targetNodeID: 'ready' },
    { sourceNodeID: 'ready', targetNodeID: 'check' }
  ];
  if (indirect) value.content.canvas.nodes.push({ id: 'preflight', type: 'readCheck', data: {} });
  return value;
}

it('updates an existing root login without duplicating it', () => {
  const value = existingLoginCandidate(false);
  const result = prepareRecordingReturn(value, value.content, 2);
  const logins = result.after.canvas.nodes.filter(node => node.type === 'signIn');
  expect(logins).toHaveLength(1);
  expect(logins[0]?.data).toMatchObject({
    sessionRef: sessionId,
    credentialRef: '',
    credentialBindingRef: '',
    modelProfile: 'login-vision'
  });
});

it('rejects an indirect existing login before creating an import the server cannot acknowledge', () => {
  const value = existingLoginCandidate(true);
  const before = structuredClone(value);
  expect(() => compileGraphDefinition(value.content.canvas)).not.toThrow();
  expect(() => prepareRecordingReturn(value, value.content, 2)).toThrow('inspection.authoring.insertConflict');
  expect(value).toEqual(before);
});

it('validates select against original and destination workflow targets', () => {
  const value = structuredClone(candidate);
  value.content.recording.steps = [
    {
      type: 'select',
      target: 'Region',
      value: 'North',
      locator: { kind: 'label', name: 'Region' },
      sourceOrigin: 'http://127.0.0.1:8080'
    }
  ];
  expect(() => prepareRecordingReturn(value, base, 2)).not.toThrow();
  value.content.recording.steps[0]!.sourceOrigin = 'https://foreign.org';
  expect(() => prepareRecordingReturn(value, base, 2)).toThrow('inspection.recorder.draftOnly');
});

it('imports explicitly selected profile only after restoring immutable source baseline for full conflict checks', () => {
  const selected = structuredClone(candidate);
  selected.content.canvas.nodes[0]!.data = {
    ...selected.content.canvas.nodes[0]!.data,
    replayProfile: 'authorized-site-v1'
  };
  selected.content.recording.sourceReplayProfile = 'strict';
  selected.content.recording.steps = [
    { type: 'tap', target: 'Apply', locator: { kind: 'id', name: 'Apply' }, sourceOrigin: 'http://127.0.0.1:8080' }
  ];
  const next = prepareRecordingReturn(selected, base, 2);
  expect(next.after.canvas.nodes[0]!.data?.replayProfile).toBe('authorized-site-v1');
  const definition = compileGraphDefinition(next.after.canvas);
  for (const node of definition.graph.nodes.filter(node =>
    ['browserOpen', 'browserCheck'].includes(String(node.data.action))
  ))
    expect((node.data.parameters as Record<string, unknown>)?.replayProfile).toBe('authorized-site-v1');
  const changed: typeof candidate.content = { ...structuredClone(candidate.content), ...structuredClone(base) };
  changed.canvas.nodes[0]!.data = { ...changed.canvas.nodes[0]!.data, replayProfile: 'authorized-site-v1' };
  expect(() => prepareRecordingReturn(selected, changed, 2)).toThrow('inspection.authoring.conflict');
  delete selected.content.recording.sourceReplayProfile;
  expect(() => prepareRecordingReturn(selected, base, 2)).toThrow('inspection.authoring.conflict');
});

it.each([
  { type: 'assertText', target: 'Receipt saved' },
  { type: 'assertElement', target: '#receipt' },
  { type: 'assertRequest', target: '/orders', value: '201' },
  { type: 'assertRequest', target: '/orders' },
  { type: 'assert', target: 'The receipt shows the order' }
] as const)(
  'imports the reviewed $type on the selected check and keeps its other settings and undo source',
  assertion => {
    const returned = structuredClone(candidate);
    Object.assign(returned.content.canvas.nodes[2]!.data, {
      assertRequestStatus: '404',
      extractionPrompt: 'Order ID'
    });
    returned.content.recording.reviewAssertion = assertion;
    const current = structuredClone(returned.content);
    const original = structuredClone(current.canvas);
    const { before, after } = prepareRecordingReturn(returned, current, 2);
    const check = after.canvas.nodes.find(node => node.id === 'check')!;
    expect(check.data).toMatchObject({
      assertionMode: assertion.type,
      [assertion.type === 'assert' ? 'prompt' : assertion.type]: assertion.target,
      modelProfile: 'fixture',
      extractionPrompt: 'Order ID'
    });
    if (assertion.type === 'assertRequest')
      expect(check.data?.assertRequestStatus || undefined).toBe('value' in assertion ? assertion.value : undefined);
    else expect(check.data?.assertRequestStatus).toBe('404');
    expect(before.canvas).toEqual(original);
    expect(current.canvas).toEqual(original);
    expect(returned.content.canvas).toEqual(original);
  }
);

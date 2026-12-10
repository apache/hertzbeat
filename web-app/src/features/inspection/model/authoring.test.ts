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
import { describe, expect, it } from 'vitest';
import {
  applyAuthoringProposal,
  authoringNodes,
  undoAuthoring,
  type AuthoringDraft,
  type AuthoringProposal
} from './authoring';
const base: AuthoringDraft = {
  name: 'Manual name',
  canvas: {
    nodes: [
      {
        id: 'open',
        type: 'openPage',
        data: { targetUrl: 'https://synthetic.invalid', password: 'must-not-send', variables: { secret: 'hidden' } }
      },
      { id: 'check', type: 'naturalCheck', data: { prompt: 'Original', modelProfile: 'manual-model@1' } },
      { id: 'report', type: 'report', data: {} }
    ],
    edges: [
      { sourceNodeID: 'open', targetNodeID: 'check' },
      { sourceNodeID: 'check', targetNodeID: 'report' }
    ]
  }
};
const proposal: AuthoringProposal = {
  name: '',
  changes: [{ nodeId: 'check', field: 'prompt', value: 'Metric is 42' }],
  additions: []
};
describe('typed authoring proposals', () => {
  it('sends public fields without resource references', () => {
    const serialized = JSON.stringify(authoringNodes(base.canvas));
    expect(serialized).not.toContain('must-not-send');
    expect(serialized).not.toContain('hidden');
    expect(serialized).not.toContain('manual-model@1');
  });
  it('preserves unrelated manual edits and never changes a selected model', () => {
    const current = structuredClone(base);
    current.name = 'New manual name';
    current.canvas.nodes[0]!.data = { targetUrl: 'https://manual.invalid' };
    const result = applyAuthoringProposal(current, base, proposal, 'other-model@1');
    expect(result.after.name).toBe('New manual name');
    expect(result.after.canvas.nodes[0]!.data).toEqual(current.canvas.nodes[0]!.data);
    expect(result.after.canvas.nodes[1]!.data).toEqual({ prompt: 'Metric is 42', modelProfile: 'manual-model@1' });
    expect(undoAuthoring(result.after, result)).toEqual(current);
    const edited = structuredClone(result.after);
    edited.name = 'Later manual edit';
    expect(() => undoAuthoring(edited, result)).toThrow('inspection.authoring.undoConflict');
  });
  it('rejects stale fields without overwriting manual content', () => {
    const current = structuredClone(base);
    current.canvas.nodes[1]!.data = { prompt: 'Manual edit' };
    expect(() => applyAuthoringProposal(current, base, proposal, '')).toThrow('inspection.authoring.conflict');
    expect(current.canvas.nodes[1]!.data).toEqual({ prompt: 'Manual edit' });
  });
  it('inserts typed nodes into one path and refuses to replace branches', () => {
    const addition = {
      name: '',
      changes: [],
      additions: [{ id: 'new', afterNodeId: 'open', type: 'signIn', fields: { readyText: 'Workspace' } }]
    };
    const result = applyAuthoringProposal(base, base, addition, 'vision@1');
    expect(result.after.canvas.edges).toContainEqual({
      sourceNodeID: 'new',
      sourcePortID: 'next',
      targetNodeID: 'check'
    });
    const branching = structuredClone(base);
    branching.canvas.edges.push({ sourceNodeID: 'open', targetNodeID: 'report' });
    expect(() => applyAuthoringProposal(branching, branching, addition, '')).toThrow(
      'inspection.authoring.insertConflict'
    );
  });
});

describe('naturalCheck authoring', () => {
  function draftWithMode(assertionMode: string) {
    const draft = structuredClone(base);
    draft.canvas.nodes[1]!.data = {
      ...draft.canvas.nodes[1]!.data,
      assertionMode,
      assertText: 'Orders',
      assertElement: '#orders',
      assertRequest: '/orders',
      assertRequestStatus: '200',
      operations: [{ kind: 'input', target: 'Search', value: 'recorded order number' }]
    };
    return draft;
  }

  it.each(['assertText', 'assertElement', 'assertRequest'])('hides %s targets and rejects prompt edits', mode => {
    const draft = draftWithMode(mode);
    expect(authoringNodes(draft.canvas)[1]!.fields).toEqual({ assertionMode: mode });
    expect(() => applyAuthoringProposal(draft, draft, proposal, '')).toThrow('inspection.authoring.invalid');
  });

  it('exposes only the prompt and accepts edits across implicit and explicit visual modes', () => {
    const current = draftWithMode('assert');
    expect(authoringNodes(base.canvas)[1]!.fields).toEqual({ prompt: 'Original' });
    expect(authoringNodes(current.canvas)[1]!.fields).toEqual({ prompt: 'Original' });
    const { after } = applyAuthoringProposal(current, base, proposal, '');
    expect(after.canvas.nodes[1]!.data?.prompt).toBe('Metric is 42');
  });

  it('rejects an unknown assertion mode', () => {
    const draft = draftWithMode('assertOther');
    expect(() => authoringNodes(draft.canvas)).toThrow('inspection.authoring.invalid');
    expect(() => applyAuthoringProposal(draft, draft, proposal, '')).toThrow('inspection.authoring.invalid');
  });

  it.each([
    ['assert', 'assertText'],
    ['assertText', 'assert']
  ])('preserves a concurrent switch from %s to %s', (originalMode, currentMode) => {
    const original = draftWithMode(originalMode);
    const current = draftWithMode(currentMode);
    const before = structuredClone(current);
    expect(() => applyAuthoringProposal(current, original, proposal, '')).toThrow('inspection.authoring.conflict');
    expect(current).toEqual(before);
  });

  it('adds a visual check after a deterministic check', () => {
    const draft = draftWithMode('assertText');
    const fields = { prompt: 'The order total is visible' };
    const addition = { id: 'visual', afterNodeId: 'check', type: 'naturalCheck', fields };
    const { after } = applyAuthoringProposal(draft, draft, { name: '', changes: [], additions: [addition] }, '');
    expect(after.canvas.nodes.find(node => node.id === 'check')?.data).toMatchObject({
      assertionMode: 'assertText',
      assertText: 'Orders',
      prompt: 'Original'
    });
    expect(authoringNodes(after.canvas)).toContainEqual({ id: 'visual', type: 'naturalCheck', fields });
    expect(after.canvas.edges).toContainEqual(
      expect.objectContaining({ sourceNodeID: 'check', targetNodeID: 'visual' })
    );
  });
});

it('limits context by node type and applies only an explicit timeout edit', () => {
  const draft = structuredClone(base);
  draft.canvas.nodes[1]!.data = {
    targetUrl: 'https://must-not-send.invalid',
    prompt: 'Metric must exceed 90',
    timeoutMs: 10000,
    scheduleEnabled: true
  };
  expect(authoringNodes(draft.canvas)[1]!.fields).not.toHaveProperty('targetUrl');
  const result = applyAuthoringProposal(
    draft,
    draft,
    { name: '', changes: [{ nodeId: 'check', field: 'timeoutMs', value: 30000 }], additions: [] },
    ''
  );
  expect(result.after.canvas.nodes[1]!.data).toEqual({ ...draft.canvas.nodes[1]!.data, timeoutMs: 30000 });
});

it('binds an explicitly chosen vision profile only to generated unconfigured checks', async () => {
  const { withAuthoringVision } = await import('./authoring');
  const draft = structuredClone(base);
  draft.canvas.nodes.push({ id: 'new-check', type: 'naturalCheck', data: { prompt: '' } });
  const edited = {
    name: '',
    changes: [{ nodeId: 'new-check', field: 'prompt', value: 'Map is visible' }],
    additions: []
  };
  const bound = withAuthoringVision(draft, edited, 'vision@2');
  expect(bound.changes).toContainEqual({ nodeId: 'new-check', field: 'modelProfile', value: 'vision@2' });
  expect(bound.changes).not.toContainEqual(expect.objectContaining({ nodeId: 'check', field: 'modelProfile' }));
  expect(withAuthoringVision(base, proposal, 'vision@2').changes).toEqual(proposal.changes);
});

it('preserves same-anchor insertion order and rejects terminal insertion', () => {
  const additions = [
    { id: 'first', afterNodeId: 'open', type: 'pageReady', fields: { readyText: 'Ready' } },
    { id: 'second', afterNodeId: 'open', type: 'naturalCheck', fields: { prompt: 'Metric 42' } }
  ];
  const result = applyAuthoringProposal(base, base, { name: '', changes: [], additions }, '');
  expect(result.after.canvas.edges).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ sourceNodeID: 'open', targetNodeID: 'first' }),
      expect.objectContaining({ sourceNodeID: 'first', targetNodeID: 'second' }),
      expect.objectContaining({ sourceNodeID: 'second', targetNodeID: 'check' })
    ])
  );
  expect(() =>
    applyAuthoringProposal(
      base,
      base,
      { name: '', changes: [], additions: [{ ...additions[0]!, afterNodeId: 'report' }] },
      ''
    )
  ).toThrow('inspection.authoring.insertConflict');
});

it('applies a strict ordered subset using the original recorded operations and rejects stale cleanup', () => {
  const draft = structuredClone(base);
  const tap = {
    kind: 'tap',
    target: 'Apply',
    sourceOrigin: 'https://example.org',
    locator: { kind: 'id', name: 'apply' }
  };
  const input = {
    kind: 'input',
    target: 'Search',
    value: 'private-fixture',
    locator: { kind: 'label', name: 'Search' }
  };
  draft.canvas.nodes.push({ id: 'group', type: 'stepGroup', data: { operations: [tap, tap, input] } });
  const summary = authoringNodes(draft.canvas).at(-1)!.fields.operations;
  expect(summary).toEqual([
    { kind: 'tap', firstIdenticalIndex: 0 },
    { kind: 'tap', firstIdenticalIndex: 0 },
    { kind: 'input', firstIdenticalIndex: 2 }
  ]);
  const edit = (value: number[]) => ({
    name: '',
    changes: [{ nodeId: 'group', field: 'operations', value }],
    additions: []
  });
  const result = applyAuthoringProposal(draft, draft, edit([0, 2]), '');
  expect(result.after.canvas.nodes.at(-1)!.data?.operations).toEqual([tap, input]);
  expect(() => applyAuthoringProposal(result.after, draft, edit([0, 2]), '')).toThrow();
  for (const invalid of [[1, 0], [-1], [3], [1, 1], [], [0, 1, 2]]) {
    expect(() => applyAuthoringProposal(draft, draft, edit(invalid), '')).toThrow();
  }
});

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
import { frozenCanvas, nodeExecutions } from './workflow-run-view';
import { trajectoryEntries } from './workflow-trajectory';
import type { WorkflowRun, ActionReceipt } from './workflow-contract';
const run = {
  workflowRef: 'flow@1',
  snapshotJson: JSON.stringify({
    definitions: {
      'flow@1': {
        graph: {
          editorWorkflow: { nodes: [{ id: 'check', type: 'naturalCheck', data: { title: 'Frozen title' } }], edges: [] }
        }
      }
    }
  })
} as WorkflowRun;
describe('frozen canvas execution view', () => {
  it('does not pick the last receipt across repeated invocations', () => {
    const rows = ['first', 'second'].map((id, index) => ({
      nodeId: 'check',
      nodeRunId: id,
      action: 'browserCheck',
      state: 'COMPLETED',
      createdAt: index,
      finishedAt: index + 1,
      detailJson: JSON.stringify({ workflowRef: 'flow@1', invocationId: id, outputs: { passed: index === 1 } })
    }));
    expect(nodeExecutions(run, rows, []).get('check')?.state).toBe('NOT_RECORDED');
    expect(nodeExecutions(run, rows, [], 'flow@1', [], 'first').get('check')?.state).toBe('FAILED');
    expect(nodeExecutions(run, rows, [], 'flow@1', [], 'second').get('check')?.state).toBe('PASSED');
  });
  it('maps an ordinary canvas start to its recorded runtime control step', () => {
    const snapshot = JSON.parse(run.snapshotJson);
    snapshot.definitions['flow@1'].graph.editorWorkflow.nodes = [
      { id: 'begin', type: 'start', data: { title: 'Begin' } }
    ];
    const started = { ...run, snapshotJson: JSON.stringify(snapshot) };
    const events = [
      { sequence: 1, type: 'GraphRunStartedEvent', nodeId: null, nodeRunId: null, containerId: 'root', createdAt: 1 },
      { sequence: 2, type: 'NodeRunStartedEvent', nodeId: 'start', nodeRunId: 's1', containerId: 'root', createdAt: 2 },
      {
        sequence: 3,
        type: 'NodeRunSucceededEvent',
        nodeId: 'start',
        nodeRunId: 's1',
        containerId: 'root',
        createdAt: 4
      }
    ];
    expect(nodeExecutions(started, [], events).get('begin')).toMatchObject({ state: 'COMPLETED', durationMs: 2 });
    expect(trajectoryEntries(started, [], events)).toMatchObject([
      { title: 'Begin', state: 'COMPLETED', durationMs: 2 }
    ]);
  });
  it('uses only the run version and never substitutes a current draft', () => {
    expect(frozenCanvas(run)?.nodes[0]?.data).toEqual({ title: 'Frozen title' });
    expect(frozenCanvas(run, 'flow@2')).toBeUndefined();
    expect(frozenCanvas({ ...run, snapshotJson: '{}' })).toBeUndefined();
  });
  it('does not overlay a child receipt on an identically named parent node', () => {
    const row = {
      nodeId: 'check',
      state: 'COMPLETED',
      detailJson: '{"workflowRef":"child@1"}',
      createdAt: 1,
      finishedAt: 5
    } as ActionReceipt;
    expect(nodeExecutions(run, [row], []).get('check')?.state).toBe('NOT_RECORDED');
  });
  it('shows only recorded duration and state while running', () => {
    const row = {
      nodeId: 'check',
      state: 'STARTED',
      detailJson: '{}',
      createdAt: 1,
      finishedAt: null
    } as ActionReceipt;
    expect(nodeExecutions(run, [row], []).get('check')).toMatchObject({ state: 'STARTED' });
    expect(nodeExecutions(run, [row], []).get('check')?.durationMs).toBeUndefined();
  });
  it('distinguishes a business assertion failure from successful execution', () => {
    const row = {
      nodeId: 'check',
      action: 'inspection',
      state: 'COMPLETED',
      detailJson: '{"outputs":{"passed":false}}',
      createdAt: 1,
      finishedAt: 5
    } as ActionReceipt;
    expect(nodeExecutions(run, [row], []).get('check')?.state).toBe('FAILED');
    expect(nodeExecutions(run, [{ ...row, detailJson: '{}' }], []).get('check')?.state).toBe('INCOMPLETE');
  });
  it('shows runtime cancellation as cancellation, not a failed business assertion', () => {
    const row = {
      nodeId: 'check',
      action: 'inspection',
      state: 'FAILED',
      detailJson: '{"errorCode":"RUNTIME_CANCELLED"}',
      createdAt: 1,
      finishedAt: 5
    } as ActionReceipt;
    expect(nodeExecutions(run, [row], []).get('check')?.state).toBe('CANCELLED');
  });
});

const nodeEvents = (scope: string | null, nodeRunId = 'node-run') => [
  { sequence: 1, type: 'NodeRunStartedEvent', nodeId: 'check', nodeRunId, containerId: scope, createdAt: 10 },
  { sequence: 2, type: 'NodeRunSucceededEvent', nodeId: 'check', nodeRunId, containerId: scope, createdAt: 25 }
];
const invocation = (id: string, reference: string, scope: string): ActionReceipt => ({
  nodeRunId: `invocation-${id}`,
  nodeId: '',
  action: 'control',
  state: 'COMPLETED',
  createdAt: 1,
  finishedAt: 30,
  detailJson: JSON.stringify({ invocationId: id, workflowRef: reference, executionScopeId: scope })
});
it('never borrows a child-only event stream for an unexecuted parent node', () => {
  const events = nodeEvents('child:one');
  expect(nodeExecutions(run, [], events).get('check')).toEqual({ nodeId: 'check', state: 'NOT_RECORDED' });
  expect(
    nodeExecutions(run, [invocation('parent', 'flow@1', 'root')], events, 'flow@1', [], 'parent').get('check')
  ).toEqual({ nodeId: 'check', state: 'NOT_RECORDED' });
});
it('uses only root events for legacy root history, even when a child uses the same node id', () => {
  const events = [...nodeEvents('root', 'parent-node'), ...nodeEvents('child:one', 'child-node')];
  expect(nodeExecutions(run, [], events).get('check')).toEqual({ nodeId: 'check', state: 'COMPLETED', durationMs: 15 });
  expect(nodeExecutions(run, [], nodeEvents(null)).get('check')).toEqual({ nodeId: 'check', state: 'NOT_RECORDED' });
});
it('requires unambiguous persisted scope evidence for an explicitly selected invocation', () => {
  const root = invocation('parent', 'flow@1', 'root');
  expect(nodeExecutions(run, [root], nodeEvents('root'), 'flow@1', [], 'parent').get('check')).toEqual({
    nodeId: 'check',
    state: 'COMPLETED',
    durationMs: 15
  });
  expect(nodeExecutions(run, [root], nodeEvents('root'), 'flow@1', [], 'unknown').get('check')).toEqual({
    nodeId: 'check',
    state: 'NOT_RECORDED'
  });
  const conflicting = invocation('parent', 'flow@1', 'child:wrong');
  expect(nodeExecutions(run, [root, conflicting], nodeEvents('root'), 'flow@1', [], 'parent').get('check')).toEqual({
    nodeId: 'check',
    state: 'NOT_RECORDED'
  });
});
it('selects a child event stream only through that invocation scope, never a sibling or the root', () => {
  const snapshot = JSON.parse(run.snapshotJson);
  snapshot.definitions['child@1'] = structuredClone(snapshot.definitions['flow@1']);
  const parent = { ...run, snapshotJson: JSON.stringify(snapshot) };
  const rows = [invocation('one', 'child@1', 'child:one'), invocation('two', 'child@1', 'child:two')];
  const events = [...nodeEvents('root'), ...nodeEvents('child:two')];
  expect(nodeExecutions(parent, rows, events, 'child@1', [], 'one').get('check')).toEqual({
    nodeId: 'check',
    state: 'NOT_RECORDED'
  });
  expect(nodeExecutions(parent, rows, events, 'child@1', [], 'two').get('check')).toEqual({
    nodeId: 'check',
    state: 'COMPLETED',
    durationMs: 15
  });
  expect(nodeExecutions(parent, [], events, 'child@1').get('check')).toEqual({
    nodeId: 'check',
    state: 'NOT_RECORDED'
  });
});

function groupRun(nodes: Array<{ id: string; type: string; data?: { operations: { kind: string }[] } }>) {
  const edges = nodes.slice(1).map((node, index) => ({ sourceNodeID: nodes[index]!.id, targetNodeID: node.id }));
  const graph = { editorWorkflow: { nodes, edges } };
  return { ...run, snapshotJson: JSON.stringify({ definitions: { [run.workflowRef]: { graph } } }) };
}

function browserReceipt(nodeId: string, durationMs: number, passed = true): ActionReceipt {
  return {
    nodeId,
    nodeRunId: nodeId + '-run',
    action: 'browserCheck',
    state: 'COMPLETED',
    createdAt: 10,
    finishedAt: 10 + durationMs,
    detailJson: JSON.stringify({ outputs: { passed } })
  };
}

function checkReport(receipt: ActionReceipt, steps: Array<[string, string, number]>) {
  return {
    ...receipt,
    title: receipt.nodeId,
    workflowRef: run.workflowRef,
    errorCode: '',
    steps: steps.map(([type, status, durationMs], index) => ({
      index,
      type,
      status,
      durationMs,
      instruction: '',
      errorCode: '',
      observed: ''
    }))
  };
}

const recorded = { id: 'recorded-steps-1', type: 'stepGroup', data: { operations: [{ kind: 'tap' }] } };
const assertion = { id: 'assertion', type: 'naturalCheck' };

it.each([
  [true, 'COMPLETED'],
  [false, 'FAILED']
] as const)('keeps the two-operation browser receipt and duration when its outcome is %s', (passed, state) => {
  const group = { ...recorded, data: { operations: [{ kind: 'tap' }, { kind: 'wait' }] } };
  const own = browserReceipt(group.id, 151, passed);
  const check = browserReceipt(assertion.id, 4685);
  const report = checkReport(check, [['assert', 'PASSED', 4685]]);
  const results = nodeExecutions(groupRun([group, assertion]), [own, check], [], run.workflowRef, [report]);
  expect(results.get(group.id)).toEqual({ nodeId: group.id, state, durationMs: 151, receipt: own });
});

it('retains the distinct receipts and durations of a recorded operation and two assertions', () => {
  const second = { ...assertion, id: 'second' };
  const own = browserReceipt(recorded.id, 77);
  const firstCheck = browserReceipt(assertion.id, 4685);
  const secondCheck = browserReceipt(second.id, 4760, false);
  const results = nodeExecutions(
    groupRun([recorded, assertion, second]),
    [own, firstCheck, secondCheck],
    [],
    run.workflowRef,
    [checkReport(firstCheck, [['assert', 'PASSED', 4685]]), checkReport(secondCheck, [['assert', 'FAILED', 4760]])]
  );
  expect(results.get(recorded.id)).toMatchObject({ state: 'COMPLETED', durationMs: 77, receipt: own });
  expect(results.get(assertion.id)).toMatchObject({ state: 'PASSED', durationMs: 4685, receipt: firstCheck });
  expect(results.get(second.id)).toMatchObject({ state: 'FAILED', durationMs: 4760, receipt: secondCheck });
});

it('starts a folded group at step zero after a standalone group', () => {
  const folded = { ...recorded, id: 'legacy' };
  const own = browserReceipt(recorded.id, 77);
  const check = browserReceipt(assertion.id, 50, false);
  const report = checkReport(check, [
    ['tap', 'PASSED', 10],
    ['assert', 'FAILED', 40]
  ]);
  const results = nodeExecutions(groupRun([recorded, folded, assertion]), [own, check], [], run.workflowRef, [report]);
  expect(results.get(folded.id)).toMatchObject({ state: 'COMPLETED', durationMs: 10, receipt: check });
});

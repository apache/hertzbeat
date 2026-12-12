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
import { afterEach, expect, it, vi } from 'vitest';
import type { ActionReceipt } from '../model/workflow-contract';
import type { ReportEntry } from '../model/workflow-report-contract';
import { useRuntimeView } from './use-runtime-view';

const state = vi.hoisted(() => ({
  children: [] as Array<{ id: string; caller: string }>,
  receipts: [] as ActionReceipt[],
  checks: [] as ReportEntry[]
}));
afterEach(() => {
  state.children = [];
  state.receipts = [];
  state.checks = [];
});
vi.mock('./use-workflow-queries', () => ({
  useWorkflowRun: () => ({
    active: false,
    run: {
      data: {
        workflowRef: 'root@1',
        snapshotJson: JSON.stringify({
          definitions: {
            'root@1': {
              graph: {
                editorWorkflow: {
                  nodes: [
                    { id: 'call', type: 'childFlow', data: { workflowRef: 'child@1' } },
                    { id: 'monitor', type: 'readCheck' }
                  ],
                  edges: []
                }
              }
            },
            'child@1': { graph: { editorWorkflow: { nodes: [], edges: [] } } }
          }
        })
      }
    },
    receipts: {
      data: [{ detailJson: JSON.stringify({ invocationId: 'root', executionScopeId: 'root' }) }, ...state.receipts]
    }
  })
}));
vi.mock('./use-workflow-report', () => ({
  useRunEvidence: () => ({
    events: { data: [] },
    report: {
      data: {
        checks: state.checks,
        deliveries: state.children.map(child => ({
          nodeRunId: `invocation-${child.id}`,
          nodeId: child.caller,
          action: 'control',
          workflowRef: 'child@1',
          invocationId: child.id,
          parentInvocationId: 'root',
          executionScopeId: `child:${child.id}`,
          state: 'COMPLETED',
          createdAt: 1
        }))
      }
    }
  })
}));

function monitorReceipt(outputs: Record<string, unknown>): ActionReceipt {
  return {
    nodeId: 'monitor',
    nodeRunId: 'sample-2',
    action: 'readCheck',
    state: 'COMPLETED',
    createdAt: 10,
    finishedAt: 15,
    detailJson: JSON.stringify({ invocationId: 'root', workflowRef: 'root@1', outputs })
  };
}

function monitorCheck(receipt: ActionReceipt, outcome: string): ReportEntry {
  return { ...receipt, workflowRef: 'root@1', invocationId: 'root', title: 'Monitor', outcome, errorCode: '' };
}

it.each([
  ['MISSING', false, 'INCOMPLETE'],
  ['UNAVAILABLE', false, 'INCOMPLETE'],
  ['STALE', false, 'INCOMPLETE'],
  ['AMBIGUOUS', false, 'INCOMPLETE'],
  ['TIME_UNAVAILABLE', false, 'INCOMPLETE'],
  ['NON_NUMERIC', false, 'INCOMPLETE'],
  ['MISSING', true, 'INCOMPLETE'],
  ['PASSED', false, 'INCOMPLETE'],
  ['ASSERTION_FAILED', true, 'INCOMPLETE'],
  ['unknown', false, 'INCOMPLETE'],
  [undefined, true, 'INCOMPLETE'],
  ['PASSED', 'true', 'INCOMPLETE'],
  ['ASSERTION_FAILED', undefined, 'INCOMPLETE'],
  ['PASSED', true, 'PASSED'],
  ['ASSERTION_FAILED', false, 'FAILED']
] as const)('projects readCheck %s with passed=%s as %s with or without a report', (sample, passed, expected) => {
  const receipt = monitorReceipt({ state: sample, passed });
  state.receipts = [receipt];
  const { result, rerender } = renderHook(() => useRuntimeView('run'));
  expect(result.current.execution.nodes.get('monitor')).toMatchObject({ state: expected, durationMs: 5, receipt });
  state.checks = [monitorCheck(receipt, expected)];
  rerender();
  expect(result.current.execution.nodes.get('monitor')).toMatchObject({ state: expected, durationMs: 5, receipt });
});

it('uses only the readCheck outcome for the same workflow, invocation and node execution', () => {
  const receipt = monitorReceipt({ state: 'PASSED', passed: true });
  state.receipts = [receipt];
  const check = monitorCheck(receipt, 'INCOMPLETE');
  state.checks = [
    { ...check, invocationId: 'child' },
    { ...check, workflowRef: 'child@1' },
    { ...check, nodeRunId: 'sample-1' },
    { ...check, state: 'STARTED' }
  ];
  const { result, rerender } = renderHook(() => useRuntimeView('run'));
  expect(result.current.execution.nodes.get('monitor')?.state).toBe('PASSED');
  state.checks = [...state.checks, check];
  rerender();
  expect(result.current.execution.nodes.get('monitor')?.state).toBe('INCOMPLETE');
  act(() => result.current.execution.select('monitor'));
  expect(result.current.ui.selected).toBe('sample-2');
});

it('selects the exact child invocation for its frozen caller', () => {
  state.children = [
    { id: 'first', caller: 'call' },
    { id: 'other', caller: 'another-call' }
  ];
  const { result } = renderHook(() => useRuntimeView('run'));
  act(() => result.current.execution.select('call'));
  expect(result.current.ui).toMatchObject({ reference: 'child@1', invocationId: 'first' });
});
it('opens the trajectory when a caller has multiple invocations instead of picking one', () => {
  state.children = [
    { id: 'first', caller: 'call' },
    { id: 'second', caller: 'call' }
  ];
  const { result } = renderHook(() => useRuntimeView('run'));
  act(() => result.current.execution.select('call'));
  expect(result.current.ui).toMatchObject({ trajectory: true });
  expect(result.current.ui.reference).toBeUndefined();
});
it('does not borrow another caller execution when a modern child has no receipt', () => {
  state.children = [{ id: 'other', caller: 'another-call' }];
  const { result } = renderHook(() => useRuntimeView('run'));
  act(() => result.current.execution.select('call'));
  expect(result.current.ui).toMatchObject({ trajectory: true });
  expect(result.current.ui.reference).toBeUndefined();
});

it('opens the existing trajectory for linear trials and keeps the canvas reachable', () => {
  const { result } = renderHook(() => useRuntimeView('run', true));
  expect(result.current.ui.trajectory).toBe(true);
  act(() => result.current.update({ trajectory: false }));
  expect(result.current.ui.trajectory).toBe(false);
});

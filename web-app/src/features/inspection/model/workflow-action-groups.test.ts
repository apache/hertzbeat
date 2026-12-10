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
import type { WorkflowJSON } from '@flowgram.ai/free-layout-editor';
import type { ActionReceipt } from './workflow-contract';
import type { ReportEntry } from './workflow-report-contract';
import type { NodeExecution } from './workflow-run-view';
import { projectActionGroups } from './workflow-action-groups';
const canvas: WorkflowJSON = {
  nodes: [
    { id: 'wait', type: 'stepGroup', data: { operations: [{ kind: 'wait' }] } },
    { id: 'tap', type: 'stepGroup', data: { operations: [{ kind: 'tap' }] } },
    { id: 'check', type: 'naturalCheck' }
  ],
  edges: [
    { sourceNodeID: 'wait', targetNodeID: 'tap' },
    { sourceNodeID: 'tap', targetNodeID: 'check' }
  ]
};
const receipt = { nodeRunId: 'recorded' } as ActionReceipt;
const results = () => new Map<string, NodeExecution>([['check', { nodeId: 'check', state: 'FAILED', receipt }]]);
const entry = {
  nodeId: 'check',
  nodeRunId: 'recorded',
  workflowRef: 'flow@1',
  steps: [
    { index: 0, type: 'wait', status: 'PASSED', durationMs: 20 },
    { index: 1, type: 'tap', status: 'PASSED', durationMs: 30 },
    { index: 2, type: 'assert', status: 'FAILED', durationMs: 40 }
  ]
} as ReportEntry;
it('shows each folded group from its recorded operations even when the assertion fails', () => {
  const value = results();
  projectActionGroups(canvas, 'flow@1', [entry], value);
  expect(value.get('wait')).toMatchObject({ state: 'COMPLETED', durationMs: 20, receipt });
  expect(value.get('tap')).toMatchObject({ state: 'COMPLETED', durationMs: 30, receipt });
  expect(value.get('check')?.state).toBe('FAILED');
});
it('does not invent evidence for a missing, unexecuted or different child-version operation', () => {
  const value = results();
  projectActionGroups(canvas, 'other@1', [entry], value);
  expect(value.has('wait')).toBe(false);
  projectActionGroups(canvas, 'flow@1', [{ ...entry, steps: [{ ...entry.steps![0]!, status: 'FAILED' }] }], value);
  expect(value.get('wait')?.state).toBe('FAILED');
  expect(value.has('tap')).toBe(false);
});

it('keeps login evidence separate from configured operation indexes', () => {
  const value = results();
  projectActionGroups(
    canvas,
    'flow@1',
    [
      {
        ...entry,
        steps: [
          {
            index: -2,
            type: 'login-discovery-dom',
            status: 'PASSED',
            durationMs: 500,
            instruction: '',
            errorCode: '',
            observed: ''
          },
          { index: -1, type: 'login', status: 'PASSED', durationMs: 600, instruction: '', errorCode: '', observed: '' },
          ...entry.steps!
        ]
      }
    ],
    value
  );
  expect(value.get('wait')).toMatchObject({ state: 'COMPLETED', durationMs: 20 });
  expect(value.get('tap')).toMatchObject({ state: 'COMPLETED', durationMs: 30 });
});

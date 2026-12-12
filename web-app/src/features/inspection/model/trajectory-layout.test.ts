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
import type { ReportEntry } from './workflow-report-contract';
import { traceGroups, traceLane, traceModelRequests } from './trajectory-layout';
const entry = (id: string, reference = 'root@1'): ReportEntry => ({
  nodeId: id,
  nodeRunId: id,
  workflowRef: reference,
  action: 'inspection',
  title: id,
  state: 'COMPLETED',
  createdAt: 1,
  errorCode: ''
});
it('keeps chronological re-entry into the parent instead of reordering the child records', () => {
  const entries = [entry('a'), entry('b', 'child@2'), entry('c')];
  expect(traceGroups(entries).map(group => group.entries.map(item => item.nodeId))).toEqual([['a'], ['b'], ['c']]);
});
it('never counts a missing cancellation receipt as zero model requests', () => {
  expect(traceModelRequests([entry('a')])).toBeUndefined();
  expect(traceModelRequests([{ ...entry('a'), modelRequestsUsed: 0 }])).toBe(0);
  expect(traceModelRequests([{ ...entry('a'), modelRequestsUsed: 2 }, entry('b')])).toBeUndefined();
  expect(traceLane({ ...entry('r'), action: 'report' })).toBe('delivery');
});

it('keeps interleaved parallel invocations separate and records their parent', () => {
  const entries = [
    { ...entry('root'), invocationId: 'r', parentInvocationId: '' },
    { ...entry('a1', 'child@1'), invocationId: 'a', parentInvocationId: 'r' },
    { ...entry('b1', 'child@1'), invocationId: 'b', parentInvocationId: 'r' },
    { ...entry('a2', 'child@1'), invocationId: 'a', parentInvocationId: 'r' }
  ];
  expect(traceGroups(entries)).toMatchObject([
    { id: 'r', depth: 0, entries: [{ nodeId: 'root' }] },
    { id: 'a', depth: 1, entries: [{ nodeId: 'a1' }, { nodeId: 'a2' }] },
    { id: 'b', depth: 1, entries: [{ nodeId: 'b1' }] }
  ]);
});

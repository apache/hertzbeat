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
import { compileGraphDefinition } from './graph-definition';

function chain(types: string[]): WorkflowJSON {
  return {
    nodes: types.map((type, index) => ({ id: `n${index}`, type, data: {} })),
    edges: types.slice(1).map((_, index) => ({ sourceNodeID: `n${index}`, targetNodeID: `n${index + 1}` }))
  };
}

it.each([
  ['openPage', 'pageReady', 'signIn', 'naturalCheck'],
  ['openPage', 'pageReady', 'signIn', 'pageReady', 'naturalCheck'],
  ['openPage', 'signIn', 'pageReady', 'signIn', 'naturalCheck']
])('rejects stale readiness or repeated login: %j', (...types) => {
  expect(() => compileGraphDefinition(chain(types))).toThrow();
});

it('rejects a branch that bypasses readiness even when another ancestor is ready', () => {
  const canvas = chain(['openPage', 'condition', 'pageReady', 'naturalCheck']);
  canvas.edges.push({ sourceNodeID: 'n1', sourcePortID: 'fail', targetNodeID: 'n3' });
  expect(() => compileGraphDefinition(canvas)).toThrow('BROWSER_PHASE_ORDER_INVALID');
});

it.each([
  ['openPage', 'pageReady', 'naturalCheck'],
  ['openPage', 'signIn', 'pageReady', 'naturalCheck']
])('accepts readiness established after the latest login: %j', (...types) => {
  expect(() => compileGraphDefinition(chain(types))).not.toThrow();
});

it('rejects a branch bypassing login before joining readiness', () => {
  const canvas = chain(['openPage', 'condition', 'signIn', 'pageReady', 'naturalCheck']);
  canvas.edges.push({ sourceNodeID: 'n1', sourcePortID: 'fail', targetNodeID: 'n3' });
  expect(() => compileGraphDefinition(canvas)).toThrow('BROWSER_PHASE_ORDER_INVALID');
});

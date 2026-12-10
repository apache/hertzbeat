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
import { createDefaultPlanWorkflow } from './workflow';
import { compileGraphDefinition } from './graph-definition';
import { authoringNodes } from '../model/authoring';

it('rejects every legacy login-based graph instead of silently opening during a check', () => {
  const canvas = createDefaultPlanWorkflow();
  canvas.nodes[0]!.type = 'login';
  canvas.nodes[1]!.type = 'stepGroup';
  canvas.nodes[1]!.data = { operations: [] };
  expect(() => compileGraphDefinition(canvas)).toThrow('LEGACY_WORKFLOW_REBUILD_REQUIRED');
  expect(() => authoringNodes(canvas)).toThrow('LEGACY_WORKFLOW_REBUILD_REQUIRED');
});

it('never places authentication or navigation parameters on a check', () => {
  const canvas = createDefaultPlanWorkflow();
  canvas.nodes[0]!.data = {
    targetUrl: 'https://synthetic.invalid/',
    credentialRef: 'untrusted',
    sessionRef: 'untrusted'
  };
  const check = compileGraphDefinition(canvas).graph.nodes.find(node => node.data.action === 'browserCheck')!;
  expect(check.data.parameters).not.toHaveProperty('credentialRef');
  expect(check.data.parameters).not.toHaveProperty('sessionRef');
  expect(check.data.parameters).not.toHaveProperty('login');
});

it.each(['signIn', 'pageReady', 'naturalCheck', 'stepGroup'])('requires an explicit open page for %s', type => {
  const canvas = createDefaultPlanWorkflow();
  canvas.nodes = [
    { id: 'begin', type: 'start', data: {} },
    { id: 'phase', type, data: {} }
  ];
  canvas.edges = [{ sourceNodeID: 'begin', targetNodeID: 'phase' }];
  expect(() => compileGraphDefinition(canvas)).toThrow('LEGACY_WORKFLOW_REBUILD_REQUIRED');
});

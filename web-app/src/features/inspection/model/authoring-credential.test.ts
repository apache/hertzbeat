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
import type { Credential } from '@/features/credentials';
import { bindAuthoringCredential } from './authoring-credential';
import { applyAuthoringProposal, type AuthoringProposal } from './authoring';
import { createDefaultPlanWorkflow } from '../flowgram/workflow';
import { compileGraphDefinition } from '../flowgram/graph-definition';
const credential: Credential = {
  id: 'synthetic',
  name: 'Operations',
  reference: 'cred:synthetic@1',
  version: 1,
  kind: 'WEB_LOGIN',
  targetOrigin: 'https://synthetic.invalid',
  bindings: [],
  revoked: false,
  accountMask: '***',
  updatedAt: 1
};
const base = { name: 'Synthetic', canvas: createDefaultPlanWorkflow() };
const proposal: AuthoringProposal = {
  credentialSelections: [{ nodeTarget: 'signin', name: 'Operations', selectionAction: 'select' }],
  name: '',
  changes: [
    { nodeId: 'plan-login', field: 'targetUrl', value: 'https://synthetic.invalid/auth/login' },
    { nodeId: 'plan-check', field: 'prompt', value: 'Pass if the map contains a red dot; otherwise fail.' }
  ],
  additions: [{ id: 'signin', type: 'signIn', afterNodeId: 'plan-login', fields: { readyText: 'Workspace' } }]
};
it('binds an explicitly named authorized credential before compilation without changing assertion meaning', () => {
  const bound = bindAuthoringCredential(base, proposal, 'Use [Operations] to sign in', [credential]);
  const applied = applyAuthoringProposal(base, base, bound, 'vision@1');
  const graph = compileGraphDefinition(applied.after.canvas);
  expect(JSON.stringify(graph)).toContain('cred:synthetic@1');
  expect(applied.after.canvas.nodes.find(n => n.id === 'signin')?.data).toMatchObject({
    credentialRef: credential.reference
  });
  expect(applied.after.canvas.nodes.find(n => n.id === 'plan-check')?.data?.prompt).toBe(proposal.changes[1]!.value);
  for (const edge of applied.after.canvas.edges) {
    const source = applied.after.canvas.nodes.find(n => n.id === edge.sourceNodeID)!;
    const target = applied.after.canvas.nodes.find(n => n.id === edge.targetNodeID)!;
    expect(source.meta!.position!.x).toBeLessThan(target.meta!.position!.x);
  }
});
it('fails closed for absent, ambiguous, revoked or unauthorized named credentials', () => {
  for (const items of [
    [],
    [credential, { ...credential, id: 'duplicate' }],
    [{ ...credential, revoked: true }],
    [{ ...credential, targetOrigin: 'https://other.invalid' }]
  ]) {
    expect(() => bindAuthoringCredential(base, proposal, 'Use [Operations] to sign in', items)).toThrow();
  }
});

it('rejects target edits made while a named credential proposal awaits confirmation', () => {
  const bound = bindAuthoringCredential(base, proposal, 'Use [Operations]', [credential]);
  const current = structuredClone(base);
  current.canvas.nodes[0]!.data = { ...current.canvas.nodes[0]!.data, targetUrl: 'https://other.invalid' };
  expect(() => applyAuthoringProposal(current, base, bound, 'vision@1')).toThrow('inspection.authoring.conflict');
});
it('uses only an existing active grant and never grants a new target', () => {
  const item = {
    ...credential,
    targetOrigin: '',
    bindings: [{ reference: 'grant:synthetic', targetOrigin: 'https://synthetic.invalid', revoked: false }]
  };
  expect(
    bindAuthoringCredential(base, proposal, 'Use 【Operations】', [item]).additions[0]?.fields.credentialBindingRef
  ).toBe('grant:synthetic');
  expect(() =>
    bindAuthoringCredential(base, proposal, 'Use [Operations]', [
      { ...item, bindings: [{ ...item.bindings[0]!, revoked: true }] }
    ])
  ).toThrow();
});

it('never infers selection from a negated or merely quoted name without a selection intent', () => {
  expect(() =>
    bindAuthoringCredential(
      base,
      { ...proposal, credentialSelections: [] },
      'Do not use [Operations]; use another account',
      [credential]
    )
  ).toThrow('inspection.authoring.credentialRequired');
});

it('supports unquoted names and changes or clears an existing login without broadcasting', () => {
  const existing = applyAuthoringProposal(base, base, proposal, 'vision@1').after;
  const change: AuthoringProposal = {
    name: '',
    changes: [],
    additions: [],
    credentialSelections: [{ nodeTarget: 'signin', name: 'Operations', selectionAction: 'select' }]
  };
  const bound = bindAuthoringCredential(existing, change, 'Use Operations to sign in', [credential]);
  expect(
    applyAuthoringProposal(existing, existing, bound, '').after.canvas.nodes.find(n => n.id === 'signin')?.data
  ).toMatchObject({ credentialRef: credential.reference, sessionRef: '' });
  const clear: AuthoringProposal = {
    ...change,
    credentialSelections: [{ nodeTarget: 'signin', name: '', selectionAction: 'clear' }]
  };
  expect(bindAuthoringCredential(existing, clear, 'Remove the account', []).changes).toContainEqual({
    nodeId: 'signin',
    field: 'credentialRef',
    value: ''
  });
  expect(() =>
    bindAuthoringCredential(
      existing,
      { ...change, credentialSelections: [{ nodeTarget: 'signin', name: '', selectionAction: 'clarify' }] },
      'Do not use Operations; which account?',
      [credential]
    )
  ).toThrow('inspection.authoring.credentialRequired');
});
it('rejects invented names, duplicate target slots and unsupported multiple login scopes', () => {
  expect(() => bindAuthoringCredential(base, proposal, 'Use another account', [credential])).toThrow();
  expect(() =>
    bindAuthoringCredential(
      base,
      { ...proposal, credentialSelections: [...proposal.credentialSelections!, ...proposal.credentialSelections!] },
      'Use Operations',
      [credential]
    )
  ).toThrow();
  const multiple = structuredClone(proposal);
  multiple.additions.push({ id: 'other', type: 'signIn', afterNodeId: 'plan-login', fields: {} });
  expect(() => bindAuthoringCredential(base, multiple, 'Use Operations', [credential])).toThrow();
});

it('rejects an unchanged revoked binding even when another active grant exists', () => {
  const existing = applyAuthoringProposal(base, base, proposal, 'vision@1').after;
  const node = existing.canvas.nodes.find(node => node.id === 'signin')!;
  node.data = { ...node.data, credentialRef: credential.reference, credentialBindingRef: 'grant:old' };
  const item = {
    ...credential,
    targetOrigin: '',
    bindings: [
      { reference: 'grant:old', targetOrigin: credential.targetOrigin, revoked: true },
      { reference: 'grant:new', targetOrigin: credential.targetOrigin, revoked: false }
    ]
  };
  expect(() => bindAuthoringCredential(existing, { name: '', changes: [], additions: [] }, 'Rename', [item])).toThrow(
    'inspection.authoring.credentialUnauthorized'
  );
});

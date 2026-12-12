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
import { authoringProposalSchema } from './authoring-api';
it('rejects reference writes, unknown actions and coercible timeout values', () => {
  for (const [field, value] of [
    ['modelProfile', 'other'],
    ['timeoutMs', '30000'],
    ['prompt', 30000]
  ]) {
    expect(
      authoringProposalSchema.safeParse({ name: '', changes: [{ nodeId: 'ready', field, value }], additions: [] })
        .success
    ).toBe(false);
  }
  expect(
    authoringProposalSchema.safeParse({
      name: '',
      changes: [],
      additions: [{ id: 'new', afterNodeId: 'open', type: 'shell', fields: {} }]
    }).success
  ).toBe(false);
  expect(
    authoringProposalSchema.parse({
      name: '',
      changes: [{ nodeId: 'ready', field: 'prompt', value: 'Check the table' }],
      additions: []
    }).changes[0]?.value
  ).toBe('Check the table');
});

it('rejects rename-only and rejects replacing manual operations', () => {
  expect(
    authoringProposalSchema.safeParse({ name: 'Synthetic renamed flow', changes: [], additions: [] }).success
  ).toBe(false);
  expect(authoringProposalSchema.safeParse({ name: '', changes: [], additions: [] }).success).toBe(false);
  expect(
    authoringProposalSchema.safeParse({
      name: '',
      changes: [{ nodeId: 'group', field: 'operations', value: [{ kind: 'tap', target: 'Continue' }] }],
      additions: []
    }).success
  ).toBe(false);
});

it('keeps path and insertion field rules strict', () => {
  for (const value of ['https://example.com/api', '/api?secret=value', '/api#part']) {
    expect(
      authoringProposalSchema.safeParse({
        name: '',
        changes: [{ nodeId: 'ready', field: 'readyRequestPath', value }],
        additions: []
      }).success
    ).toBe(false);
  }
  expect(
    authoringProposalSchema.safeParse({
      name: '',
      changes: [],
      additions: [
        {
          id: 'new',
          afterNodeId: 'open',
          type: 'signIn',
          fields: { operations: [{ kind: 'tap', target: 'Continue' }] }
        }
      ]
    }).success
  ).toBe(false);
});

it('rejects generated readiness without an observable condition', () => {
  expect(
    authoringProposalSchema.safeParse({
      name: '',
      changes: [],
      additions: [{ id: 'ready', afterNodeId: 'open', type: 'pageReady', fields: { readyText: '' } }]
    }).success
  ).toBe(false);
});

it('accepts only indexes for cleanup and only assertions for insertion', () => {
  const proposal = { name: '', additions: [], changes: [{ nodeId: 'group', field: 'operations', value: [0, 2] }] };
  expect(authoringProposalSchema.safeParse(proposal).success).toBe(true);
  for (const type of ['stepGroup', 'pageReady', 'signIn']) {
    expect(
      authoringProposalSchema.safeParse({
        name: '',
        changes: [],
        additions: [{ id: 'ai', afterNodeId: 'open', type, fields: {} }]
      }).success
    ).toBe(false);
  }
});

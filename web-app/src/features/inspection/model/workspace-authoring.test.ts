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
import { manualWorkspacePath, workspaceContextValid, workspaceOwner } from './workspace-authoring';

it('keeps recording/checkpoint ownership scoped to the authenticated workspace and user', () => {
  const owner = workspaceOwner({ workspaceId: 'synthetic', username: 'alice' });
  expect(owner).not.toBe(workspaceOwner({ workspaceId: 'synthetic', username: 'bob' }));
  expect(owner).not.toBe(workspaceOwner({ workspaceId: 'other', username: 'alice' }));
  expect(owner).not.toBe(workspaceOwner());
});

it('refuses mismatched checkpoint identities or malformed workflow destinations', () => {
  const id = '12345678-1234-4234-8234-123456789012';
  expect(manualWorkspacePath(id, { id, workflowId: null })).toBe(`/inspections/new?checkpoint=${id}`);
  expect(manualWorkspacePath(id, { id: 'other', workflowId: null })).toBeUndefined();
  expect(manualWorkspacePath('new', { id, workflowId: null })).toBeUndefined();
  for (const workflowId of ['new', 'other', 'https://synthetic.invalid']) {
    expect(manualWorkspacePath(id, { id, workflowId })).toBeUndefined();
  }
});

it('accepts only a new canvas or an exact checkpoint identity', () => {
  const id = '12345678-1234-4234-8234-123456789012';
  expect(workspaceContextValid('new')).toBe(true);
  expect(workspaceContextValid(id)).toBe(true);
  for (const value of ['', 'other', 'https://synthetic.invalid', `${id}&resume=other`]) {
    expect(workspaceContextValid(value)).toBe(false);
  }
});

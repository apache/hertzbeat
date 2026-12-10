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
import { changeBrowserOperationKind, type BrowserOperation } from './browser-actions';

it('retains complete recorded operations until the operator explicitly changes their action type', () => {
  const operation: BrowserOperation = {
    kind: 'select',
    target: 'Control',
    value: 'second',
    locator: { kind: 'role', role: 'combobox', name: 'Control', frames: [{ kind: 'id', name: 'embedded' }] }
  };
  expect(changeBrowserOperationKind(operation, 'select')).toEqual(operation);
  expect(changeBrowserOperationKind(operation, 'input')).toEqual({
    kind: 'input',
    target: 'Control',
    value: '',
    locator: { kind: 'label', name: 'Control', frames: [{ kind: 'id', name: 'embedded' }] }
  });
  expect(changeBrowserOperationKind(operation, 'check')).toMatchObject({ kind: 'check', checked: true });
  expect(changeBrowserOperationKind(operation, 'navigate')).toEqual({ kind: 'navigate', target: 'Control' });
});

it('initializes required control parameters when adding a semantic action to a Flow', () => {
  const operation: BrowserOperation = { kind: 'wait', target: 'Control' };
  expect(changeBrowserOperationKind(operation, 'scroll')).toEqual({
    kind: 'scroll',
    target: 'Page',
    locator: { kind: 'page', name: 'Page' },
    x: 0,
    y: 0
  });
  expect(changeBrowserOperationKind(operation, 'key')).toMatchObject({ key: 'Enter' });
  expect(changeBrowserOperationKind(operation, 'drag')).toMatchObject({ dx: 0, dy: 0 });
  expect(changeBrowserOperationKind(operation, 'dragdrop')).toMatchObject({
    destination: { kind: 'label', name: 'Control' }
  });
});

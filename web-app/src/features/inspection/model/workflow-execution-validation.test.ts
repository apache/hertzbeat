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
import { validateWorkflowExecution } from './workflow-execution-validation';
const reference = 'cred:00000000-0000-4000-8000-000000000001@1';
const manual = {
  credentialRef: reference,
  loginMode: 'manual',
  usernameLabel: 'Account',
  passwordLabel: 'Password',
  submitLabel: 'Sign in',
  readyText: 'Welcome'
};
const canvas = (data: Record<string, unknown>) => ({ nodes: [{ id: 'signin', type: 'signIn', data }], edges: [] });
it.each(['usernameLabel', 'passwordLabel', 'submitLabel', 'readyText'])(
  'rejects missing manual %s before execution',
  key => {
    expect(() => validateWorkflowExecution(canvas({ ...manual, [key]: '  ' }))).toThrow('LOGIN_LOCATOR_REQUIRED');
    expect(() => validateWorkflowExecution(canvas({ ...manual, modelProfile: 'vision@1', [key]: '  ' }))).toThrow(
      'LOGIN_LOCATOR_REQUIRED'
    );
  }
);
it('requires a success condition even with automatic discovery', () => {
  expect(() => validateWorkflowExecution(canvas({ credentialRef: reference, loginMode: 'ai' }))).toThrow(
    'LOGIN_LOCATOR_REQUIRED'
  );
});
it('uses the same legacy mode inference as the editor and compiler', () => {
  expect(() =>
    validateWorkflowExecution(canvas({ credentialRef: reference, readyText: 'Welcome', modelProfile: 'vision@1' }))
  ).not.toThrow();
  expect(() =>
    validateWorkflowExecution(canvas({ credentialRef: reference, usernameLabel: 'Account', readyText: 'Welcome' }))
  ).toThrow('LOGIN_LOCATOR_REQUIRED');
  expect(() => validateWorkflowExecution(canvas({ ...manual, loginMode: undefined }))).not.toThrow();
});
it('accepts explicit AI with unused old labels and complete manual configuration', () => {
  expect(() =>
    validateWorkflowExecution(canvas({ ...manual, loginMode: 'ai', passwordLabel: '', modelProfile: 'vision@1' }))
  ).not.toThrow();
  expect(() => validateWorkflowExecution(canvas(manual))).not.toThrow();
});
it('preserves saved-session priority and server-side legacy credential configuration', () => {
  expect(() =>
    validateWorkflowExecution(canvas({ credentialRef: reference, sessionRef: 'synthetic-session' }))
  ).not.toThrow();
  expect(() =>
    validateWorkflowExecution(canvas({ credentialRef: 'legacy-synthetic', modelProfile: 'vision@1' }))
  ).not.toThrow();
});
it.each([
  { credentialRef: reference, readyText: 'Welcome' },
  { ...manual, loginMode: 'ai', modelProfile: '   ' },
  { ...manual, credentialRef: 'legacy-synthetic' }
])('requires a selected profile for automatic discovery and legacy server configuration (%#)', data => {
  expect(() => validateWorkflowExecution(canvas(data))).toThrow('MODEL_PROFILE_REQUIRED');
});
it('does not infer manual mode from labels when the saved mode is unrecognized', () => {
  expect(() => validateWorkflowExecution(canvas({ ...manual, loginMode: 'unknown' }))).toThrow('LOGIN_FIELDS_INVALID');
});
it('still rejects a login without either reference', () => {
  expect(() => validateWorkflowExecution(canvas({ sessionRef: ' ' }))).toThrow('LOGIN_REFERENCE_REQUIRED');
  expect(() => validateWorkflowExecution(canvas({ ...manual, credentialRef: 'cred: ' }))).toThrow(
    'LOGIN_REFERENCE_REQUIRED'
  );
});

it('validates the selected assertion before admission, including frozen editor data', () => {
  const check = {
    id: 'check',
    type: 'naturalCheck',
    data: { assertionMode: 'assertRequest', assertRequest: '/health', assertRequestStatus: '204' }
  };
  const graph = { nodes: [check], edges: [] };
  expect(() => validateWorkflowExecution(graph)).not.toThrow();
  check.data.assertRequestStatus = '204 ';
  expect(() => validateWorkflowExecution(graph)).toThrow('INVALID_ASSERTION_STATUS');
  check.data.assertRequest = '//elsewhere.invalid';
  expect(() => validateWorkflowExecution(graph)).toThrow('INVALID_ASSERTION_PATH');
  check.data.assertionMode = 'assert';
  expect(() => validateWorkflowExecution(graph)).not.toThrow();
});

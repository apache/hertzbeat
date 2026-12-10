/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { discoveryPrompt, parseLoginSelection } from './login-discovery.mjs';

const candidates = [
  { ref: 'e0', kind: 'account', label: 'Account', placeholder: '', rect: { x: 1, y: 1, width: 50, height: 20 } },
  { ref: 'e1', kind: 'password', label: 'Password', placeholder: '', rect: { x: 1, y: 30, width: 50, height: 20 } },
  { ref: 'e2', kind: 'submit', label: 'Sign in', placeholder: '', rect: { x: 1, y: 60, width: 50, height: 20 } },
];
test('the model selects only issued DOM references and cannot return selectors or actions', () => {
  assert.deepEqual(parseLoginSelection({ accountRef: 'e0', passwordRef: 'e1', submitRef: 'e2', challenge: 'none' }, candidates),
    { accountRef: 'e0', passwordRef: 'e1', submitRef: 'e2' });
  for (const response of [
    { accountRef: '#account', passwordRef: 'e1', submitRef: 'e2', challenge: 'none' },
    { accountRef: 'e1', passwordRef: 'e0', submitRef: 'e2', challenge: 'none' },
    { accountRef: 'e0', passwordRef: 'e1', submitRef: 'e2', challenge: 'none', script: 'fetch()' },
  ]) assert.throws(() => parseLoginSelection(response, candidates), /login_discovery_invalid/);
  assert.throws(() => parseLoginSelection({ challenge: 'captcha' }, candidates), /login_human_required/);
});
test('the bounded prompt contains visible candidate semantics, not HTML or field values', () => {
  const prompt = discoveryPrompt(candidates);
  assert.match(prompt, /accountRef/);
  assert.doesNotMatch(prompt, /<input|synthetic-password|value=/);
});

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
import { validateLogin } from './login.mjs';

const login = { origin: 'https://fixture.example', username: 'synthetic-user', password: 'synthetic-password',
  usernameLabel: 'Test username', passwordLabel: 'Test password', submitLabel: 'Sign in', readyText: 'Account overview' };

test('login is optional and binds a private payload to one exact origin', () => {
  assert.equal(validateLogin(undefined, 'https://fixture.example'), undefined);
  assert.equal(validateLogin(login, 'https://fixture.example/path').origin, login.origin);
  assert.throws(() => validateLogin(login, 'https://other.example'), /credential_origin_mismatch/);
  assert.throws(() => validateLogin(login, 'http://fixture.example'), /credential_origin_mismatch/);
  assert.throws(() => validateLogin(login, 'https://fixture.example:8443'), /credential_origin_mismatch/);
});

test('rejects malformed login without echoing any supplied field', () => {
  assert.throws(() => validateLogin({ ...login, password: '' }, login.origin), /^Error: invalid_login$/);
  assert.throws(() => validateLogin({ ...login, script: 'disallowed' }, login.origin), /^Error: invalid_login$/);
});


test('worker derives unattended login behavior from the validated origin policy', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('./worker.mjs', import.meta.url), 'utf8');
  assert.match(source, /executionMode: originPolicy\?\.executionMode/);
});

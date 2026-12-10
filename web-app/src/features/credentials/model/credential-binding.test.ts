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
import { credentialBindingFor, credentialBindingValid, credentialTargetOrigin } from './credential-binding';
import type { Credential } from './credential-contract';
const credential: Credential = {
  id: 'synthetic',
  reference: 'cred:synthetic@1',
  version: 1,
  name: 'Synthetic',
  kind: 'WEB_LOGIN',
  targetOrigin: 'https://legacy.test:443',
  accountMask: 's***',
  revoked: false,
  updatedAt: 0,
  bindings: [
    { reference: 'grant:a', targetOrigin: 'https://a.test:443', revoked: false },
    { reference: 'grant:b', targetOrigin: 'https://b.test:443', revoked: false }
  ]
};
it('selects independent target grants and preserves old single-origin references', () => {
  expect(credentialBindingFor(credential, 'https://a.test/login')).toBe('grant:a');
  expect(credentialBindingFor(credential, 'https://b.test/login')).toBe('grant:b');
  expect(credentialBindingFor(credential, 'https://legacy.test/login')).toBe('');
  expect(credentialBindingFor(credential, 'https://third.test')).toBeUndefined();
  expect(credentialBindingValid(credential, 'https://b.test', 'grant:a')).toBe(false);
  expect(credentialBindingValid(credential, 'https://a.test', '')).toBe(false);
});
it('does not silently replace a revoked frozen binding with a new grant', () => {
  const changed = {
    ...credential,
    bindings: [
      { reference: 'grant:a', targetOrigin: 'https://a.test:443', revoked: true },
      { reference: 'grant:new', targetOrigin: 'https://a.test:443', revoked: false }
    ]
  };
  expect(credentialBindingValid(changed, 'https://a.test', 'grant:a')).toBe(false);
  expect(credentialBindingFor(changed, 'https://a.test')).toBe('grant:new');
  expect(credentialBindingFor({ ...changed, revoked: true }, 'https://a.test')).toBeUndefined();
});

it('shows the full origin scope rather than implying a path-only grant', () => {
  expect(credentialTargetOrigin('https://a.test/login?next=home')).toBe('https://a.test');
  expect(credentialTargetOrigin('http://a.test:8080/login')).toBe('http://a.test:8080');
});

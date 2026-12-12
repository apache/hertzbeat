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
import { describe, expect, it } from 'vitest';
import { parseCredentialCatalog } from './credential-api';

describe('managed credential public boundary', () => {
  it('accepts masked metadata and rejects a leaked secret field', () => {
    const row = {
      id: 'id',
      reference: 'cred:id@1',
      version: 1,
      name: 'Synthetic',
      kind: 'WEB_LOGIN',
      targetOrigin: 'https://example.test:443',
      accountMask: 'a***',
      revoked: false,
      updatedAt: 1
    };
    expect(parseCredentialCatalog({ encryptionReady: true, items: [row] }).items[0]?.accountMask).toBe('a***');
    expect(() =>
      parseCredentialCatalog({ encryptionReady: true, items: [{ ...row, password: 'synthetic' }] })
    ).toThrow();
  });
});

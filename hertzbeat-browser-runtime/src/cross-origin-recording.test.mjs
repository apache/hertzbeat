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
import { semanticStep, semanticOrigin } from './semantic-step.mjs';
import { publicCaptureUrl } from './capture-origin.mjs';

test('origin-aware steps retain canonical source and destination, legacy steps remain unchanged', () => {
  const step = { type: 'navigate', target: '/rfc/rfc2606', sourceOrigin: 'https://www.iana.org', navigationOrigin: 'https://www.rfc-editor.org' };
  assert.deepEqual(semanticStep(step), step);
  assert.deepEqual(semanticStep({ type: 'navigate', target: '/' }), { type: 'navigate', target: '/' });
  for (const origin of ['https://EXAMPLE.org','https://example.org/','https://example.org:443','https://u:p@example.org','https://example.org?q=x','file://host']) {
    assert.throws(() => semanticOrigin(origin));
  }
  assert.throws(() => semanticStep({ type: 'navigate', target: '/', navigationOrigin: 'https://example.org' }));
});

test('public capture never classifies URL authentication context as a public business boundary', () => {
  assert.equal(publicCaptureUrl('https://www.rfc-editor.org/rfc/rfc2606'), true);
  for (const url of ['https://login.dingtalk.com/', 'https://example.org/oauth/authorize', 'https://example.org/callback',
    'https://example.org/page?code=x', 'https://example.org/#token=x', 'https://user:secret@example.org/']) assert.equal(publicCaptureUrl(url), false);
});

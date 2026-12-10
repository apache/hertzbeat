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
import { replaySemanticStep } from './semantic-replay.mjs';

const locator = { kind: 'label', name: 'Public control' };
const blocked = [
  { type: 'tap' }, { type: 'input', value: 'synthetic-private-value' },
  { type: 'check', checked: true }, { type: 'key', key: 'Enter' },
  { type: 'drag', dx: 10, dy: 5 }, { type: 'dragdrop', destination: locator },
];
for (const action of blocked) {
  test(`origin-aware ${action.type} fails before any page access or trusted input`, async () => {
    const page = new Proxy({}, { get() { assert.fail('blocked capability must not access the page'); } });
    await assert.rejects(replaySemanticStep(page, { ...action, target: locator.name, locator,
      sourceOrigin: 'https://source.example' }, 'https://source.example', 1000), /semantic_action_unsupported/);
  });
}

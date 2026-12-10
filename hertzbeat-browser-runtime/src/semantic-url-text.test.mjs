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
import { semanticStep } from './semantic-step.mjs';

for (const path of ['https://fixture.invalid/callback?opaque=synthetic-value', '//fixture.invalid/callback#opaque', '/callback?opaque=synthetic-value']) {
  for (let depth = 0; depth <= 4; depth++) {
    let value = path;
    for (let index = 0; index < depth; index++) value = encodeURIComponent(value);
    test(`semantic fields reject a parameterized URL at decode depth ${depth} and path class ${path.startsWith('https:') ? 'absolute' : path.startsWith('//') ? 'authority' : 'relative'}`, () => {
      const steps = [
        { type: 'tap', target: value, locator: { kind: 'role', role: 'button', name: value } },
        { type: 'input', target: 'Search', locator: { kind: 'label', name: 'Search' }, value },
        { type: 'select', target: 'Filter', locator: { kind: 'id', name: 'Filter' }, value },
        { type: 'tap', target: 'Apply', locator: { kind: 'role', role: 'button', name: 'Apply', frames: [{ kind: 'title', name: value }] } },
        { type: 'dragdrop', target: 'Source', locator: { kind: 'id', name: 'Source' }, destination: { kind: 'id', name: value } },
      ];
      for (const step of steps) assert.throws(() => semanticStep(step), /^Error: WORKSPACE_RECORDING_UNSUPPORTED$/);
    });
  }
}

test('ordinary punctuation and Unicode remain valid semantic names and business values', () => {
  for (const value of ['Why?', 'Step #1', 'Status Ω', 'Release 100%', 'https://fixture.invalid/clean']) {
    const input = { type: 'input', target: value, locator: { kind: 'label', name: value }, value };
    assert.deepEqual(semanticStep(input), input);
  }
});

test('navigate rejects query and fragment punctuation encoded inside a relative path', () => {
  for (const target of ['/callback%3Fopaque%3Dsynthetic', '/callback%2523opaque']) {
    assert.throws(() => semanticStep({ type: 'navigate', target }), /^Error: WORKSPACE_RECORDING_UNSUPPORTED$/);
  }
});

test('public navigation retains typed business filters and hash routes', () => {
  for (const target of ['/orders?page=2#/list', '/orders#/details', '/orders?page=9999', '/orders#', '/orders?page=2#',
    '/orders?tab=metrics&env=prod', '/orders#/dashboard', '/orders#/dashboard?env=staging&tab=logs',
    '/orders?env=test#/dashboard/metrics?page=2']) {
    assert.equal(semanticStep({ type: 'navigate', target }).target, target);
  }
  for (const target of ['/orders?', '/orders?page=0', '/orders?page=2&token=x', '/orders?tab=metrics&tab=logs',
    '/orders?env=prod#/dashboard?env=dev', '/orders#/dashboard?code=test', '/orders?tab=arbitrary',
    '/orders?env=prod&', '/orders#/dashboard?', '/orders#/dashboard#', '/orders#/dashboard/login',
    '/orders#/other', '/logIN?page=2', '/%61uth#/list', '/orders?token=x', '/orders?page=%32', '/orders?page=10000']) {
    assert.throws(() => semanticStep({ type: 'navigate', target }), /^Error: WORKSPACE_RECORDING_UNSUPPORTED$/);
  }
});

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
import { childBindingChoice, childInputs, compileChildBindings, replaceChildBinding } from './child-input-bindings';

const snapshot = JSON.stringify({
  root: 'child@2',
  definitions: {
    'child@2': {
      inputSchema: {
        type: 'object',
        properties: {
          heading: { type: 'string' },
          count: { type: 'integer' },
          _passed: { type: 'boolean' }
        },
        required: ['heading', '_passed']
      }
    },
    'nested@1': { inputSchema: { properties: { unrelated: { type: 'string' } } } }
  }
});

describe('frozen child input bindings', () => {
  it('preserves API-authored upstream selectors and marks removed parent variables separately', () => {
    expect(childBindingChoice(['language-node', 'text'], ['summary'])).toMatchObject({
      selected: 'language-node.text',
      unavailable: false
    });
    expect(childBindingChoice(['start', 'removed'], ['summary']).unavailable).toBe(true);
  });
  it('reads only the requested immutable release and hides host-owned inputs', () => {
    expect(childInputs(snapshot, 'child@2')).toEqual([
      { name: 'heading', type: 'string', required: true },
      { name: 'count', type: 'integer', required: false }
    ]);
    expect(() => childInputs(snapshot, 'child@3')).toThrow('CHILD_INPUT_SCHEMA_UNAVAILABLE');
    expect(() => childInputs(snapshot.replaceAll('heading', 'invalid-name'), 'child@2')).toThrow(
      'CHILD_INPUT_SCHEMA_UNAVAILABLE'
    );
  });
  it('stores selectors without copying variable values or evaluating expressions', () => {
    const bindings = replaceChildBinding({}, 'heading', 'summary');
    expect(bindings).toEqual({ heading: ['start', 'summary'] });
    expect(replaceChildBinding(bindings, 'heading', undefined)).toEqual({});
    expect(() => replaceChildBinding({}, '_passed', 'summary')).toThrow('INVALID_CHILD_INPUT_BINDING');
  });
  it('preserves upstream selectors but rejects malformed or reserved overrides', () => {
    expect(compileChildBindings({ heading: ['language-node', 'text'] })).toEqual({
      heading: ['language-node', 'text']
    });
    expect(() => compileChildBindings({ heading: 'start.summary' })).toThrow('INVALID_CHILD_INPUT_BINDING');
    expect(() => compileChildBindings({ _passed: ['start', 'summary'] })).toThrow('INVALID_CHILD_INPUT_BINDING');
  });
});

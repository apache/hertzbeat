/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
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
import { messageWithLogFindings, readAgentLogFindings } from './agent-log-findings';

const snapshot = '{"kind":"log","title":"order","record":{"body":{"id":9007199254740993}}}';
const items = [{ title: 'order', snapshot }];
const state = { logFindings: { workspace: 'store', reader: 'alice', items } };
describe('personal log finding handoff', () => {
  it('keeps the selected server record as text through the first question', () => {
    const valid = readAgentLogFindings(state, 'store', 'alice');
    expect(valid).toEqual(items);
    expect(messageWithLogFindings('Why?', valid)).toBe('Why?\n\n{"logFindings":[' + snapshot + ']}');
    expect(messageWithLogFindings('Next?')).toBe('Next?');
  });
  it('drops foreign or malformed evidence instead of attaching it to the new reader', () => {
    expect(readAgentLogFindings(state, 'other', 'alice')).toBeUndefined();
    expect(readAgentLogFindings(state, 'store', 'bob')).toBeUndefined();
    for (const value of ['{', '{"title":"different","kind":"log"}', '{"title":"order","kind":"other"}']) {
      const invalid = { logFindings: { ...state.logFindings, items: [{ title: 'order', snapshot: value }] } };
      expect(readAgentLogFindings(invalid, 'store', 'alice')).toBeUndefined();
    }
  });
});

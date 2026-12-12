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
import { afterEach, expect, it } from 'vitest';
import { readRecordingSources, rememberRecordingSource } from './recording-source-history';
afterEach(() => localStorage.clear());
it('retains independent run resources across source refresh without replacing another document history', () => {
  const key = 'recording-history-fixture';
  const first = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', runId: '11111111-1111-4111-8111-111111111111' };
  const second = { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', runId: '22222222-2222-4222-8222-222222222222' };
  rememberRecordingSource(key, first.id, first.runId);
  rememberRecordingSource(key, second.id, second.runId);
  localStorage.setItem(key + ':retained:invalid', '{broken');
  expect(readRecordingSources(key)).toEqual(expect.arrayContaining([first, second]));
  expect(localStorage.getItem(key)).toBe(second.id);
  expect(readRecordingSources('other-owner')).toEqual([]);
  expect(JSON.stringify(localStorage)).not.toMatch(/clientId|steps|password|image/);
});

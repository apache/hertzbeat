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
import { recordingAuthenticationSchema, savedRecordingAuthenticationSchema } from './recording-authentication-schema';

it('retains bounded value-free login actions in live and durable authentication metadata', () => {
  const auth = {
    afterStep: 0,
    state: 'pending',
    actions: ['username', 'password', 'verification', 'submit', 'buttonClick', 'privateInput']
  };
  expect(recordingAuthenticationSchema.parse(auth)).toEqual(auth);
  expect(savedRecordingAuthenticationSchema.parse(auth)).toEqual(auth);
  expect(recordingAuthenticationSchema.parse({ afterStep: 0, state: 'pending' })).toEqual({
    afterStep: 0,
    state: 'pending'
  });
});

it('rejects values, descriptors, unknown actions and unbounded login history', () => {
  for (const actions of [
    [{ type: 'password', value: 'synthetic-secret' }],
    ['synthetic-secret'],
    Array(33).fill('username')
  ]) {
    const auth = { afterStep: 0, state: 'pending', actions };
    expect(() => recordingAuthenticationSchema.parse(auth)).toThrow();
    expect(() => savedRecordingAuthenticationSchema.parse(auth)).toThrow();
  }
});

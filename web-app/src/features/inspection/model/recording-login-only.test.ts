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
import { savedRecordingAuthenticationSchema } from '../api/recording-authentication-schema';
import { recordingAuthenticationReady, recordingImportSteps } from './recording-authentication';
import { insertRecording } from './browser-recording';
const auth = {
  state: 'configured' as const,
  afterStep: 0,
  credentialRef: 'cred:11111111-1111-4111-8111-111111111111@1',
  credentialBindingRef: '',
  loginMode: 'ai' as const,
  readyText: 'Dashboard'
};
const base = {
  name: 'Login only',
  canvas: {
    nodes: [
      { id: 'open', type: 'openPage', data: { targetUrl: 'https://example.test' } },
      { id: 'ready', type: 'pageReady', data: { readyText: 'Ready' } },
      { id: 'check', type: 'naturalCheck', data: { prompt: 'Expected', modelProfile: 'vision' } }
    ],
    edges: [
      { sourceNodeID: 'open', targetNodeID: 'ready' },
      { sourceNodeID: 'ready', targetNodeID: 'check' }
    ]
  }
};
it('accepts configured credentials without claiming live authentication and imports only the login node', () => {
  expect(savedRecordingAuthenticationSchema.parse(auth)).toEqual(auth);
  expect(recordingAuthenticationReady({ steps: [], authentication: auth })).toBe(true);
  expect(recordingImportSteps({ steps: [], authentication: auth })).toEqual([]);
  const result = insertRecording(base, base, [], 'check', 'recording-login', auth);
  expect(result.after.canvas.nodes.some(node => node.type === 'stepGroup')).toBe(false);
  expect(result.after.canvas.nodes.find(node => node.type === 'signIn')?.data).toMatchObject({
    credentialRef: auth.credentialRef,
    sessionRef: ''
  });
  expect(result.after.canvas.edges).toEqual(expect.arrayContaining([{ sourceNodeID: 'ready', targetNodeID: 'check' }]));
  expect(
    result.after.canvas.edges.some(
      edge => edge.sourceNodeID === 'open' && edge.targetNodeID === 'recording-login-authentication'
    )
  ).toBe(true);
});
it('rejects unbound pending, fake configured sessions, empty ordinary recording and invalid target', () => {
  expect(recordingAuthenticationReady({ steps: [], authentication: { state: 'pending', afterStep: 0 } })).toBe(false);
  expect(savedRecordingAuthenticationSchema.safeParse({ state: 'configured', afterStep: 0 }).success).toBe(false);
  expect(
    savedRecordingAuthenticationSchema.safeParse({
      ...auth,
      credentialRef: undefined,
      sessionId: '22222222-2222-4222-8222-222222222222'
    }).success
  ).toBe(false);
  expect(() => insertRecording(base, base, [], 'check', 'recording-login')).toThrow();
  expect(() => insertRecording(base, base, [], 'missing', 'recording-login', auth)).toThrow();
});

it('imports one credential-backed sign-in without replaying observed login actions', () => {
  const authentication = savedRecordingAuthenticationSchema.parse({
    ...auth,
    actions: ['username', 'password', 'verification', 'submit']
  });
  const result = insertRecording(base, base, [], 'check', 'recording-login', authentication);
  expect(result.after.canvas.nodes.filter(node => node.type === 'signIn')).toHaveLength(1);
  expect(result.after.canvas.nodes.some(node => node.type === 'stepGroup')).toBe(false);
  expect(result.after.canvas.nodes.find(node => node.type === 'signIn')?.data).not.toHaveProperty('actions');
  expect(recordingImportSteps({ steps: [], authentication })).toEqual([]);
});

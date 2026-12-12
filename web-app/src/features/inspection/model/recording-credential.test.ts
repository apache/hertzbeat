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
import { recordingAuthenticationReady, recordingImportSteps } from './recording-authentication';
import { recordingLoginProposal } from './recording-login-proposal';
import { savedRecordingAuthenticationSchema } from '../api/recording-authentication-schema';
const credential = {
  state: 'complete' as const,
  afterStep: 0,
  credentialRef: 'cred:11111111-1111-4111-8111-111111111111@1',
  credentialBindingRef: 'grant:22222222-2222-4222-8222-222222222222',
  readyText: 'Dashboard',
  loginMode: 'ai' as const
};
it('returns credential-backed business steps and inserts a credential login without a session', () => {
  const recording = { steps: [{ type: 'tap' as const, target: 'Inspect' }], authentication: credential };
  expect(recordingAuthenticationReady(recording)).toBe(true);
  expect(recordingImportSteps(recording)).toEqual(recording.steps);
  expect(savedRecordingAuthenticationSchema.parse(credential)).toEqual(credential);
  const proposal = recordingLoginProposal(
    {
      nodes: [
        { id: 'open', type: 'openPage' },
        { id: 'check', type: 'naturalCheck', data: { modelProfile: 'vision' } }
      ],
      edges: []
    },
    credential,
    'recording',
    'check'
  );
  expect(proposal.additions[0]?.fields).toMatchObject({
    credentialRef: credential.credentialRef,
    credentialBindingRef: credential.credentialBindingRef,
    sessionRef: '',
    loginMode: 'ai',
    readyText: 'Dashboard',
    modelProfile: 'vision'
  });
});
it('rejects pending, mixed session/credential and incomplete manual metadata', () => {
  for (const invalid of [
    { ...credential, state: 'pending' },
    { ...credential, sessionId: '22222222-2222-4222-8222-222222222222' },
    { ...credential, loginMode: 'manual' },
    { ...credential, credentialRef: 'arbitrary' },
    {
      ...credential,
      loginMode: 'manual',
      usernameLabel: 'https://example.test/?token=synthetic',
      passwordLabel: 'Password',
      submitLabel: 'Sign in'
    },
    { ...credential, password: 'synthetic-must-not-persist' },
    { ...credential, usernameLabel: 'stale-manual-label' },
    { ...credential, readyText: 'https://example.test/?token=synthetic' }
  ])
    expect(savedRecordingAuthenticationSchema.safeParse(invalid).success).toBe(false);
  expect(recordingAuthenticationReady({ steps: [], authentication: credential })).toBe(true);
  expect(
    savedRecordingAuthenticationSchema.safeParse({
      ...credential,
      loginMode: 'manual',
      usernameLabel: 'Account',
      passwordLabel: 'Password',
      submitLabel: 'Sign in'
    }).success
  ).toBe(true);
});

it('keeps manual field labels when updating an existing login and clears stale session references', () => {
  const auth = {
    ...credential,
    loginMode: 'manual' as const,
    usernameLabel: 'Account',
    passwordLabel: 'Password',
    submitLabel: 'Sign in'
  };
  const proposal = recordingLoginProposal(
    {
      nodes: [
        { id: 'open', type: 'openPage' },
        { id: 'login', type: 'signIn', data: { sessionRef: 'old-session', modelProfile: 'vision' } }
      ],
      edges: [{ sourceNodeID: 'open', targetNodeID: 'login' }]
    },
    auth,
    'recording',
    'check'
  );
  expect(proposal.additions).toEqual([]);
  expect(Object.fromEntries(proposal.changes.map(change => [change.field, change.value]))).toMatchObject({
    sessionRef: '',
    credentialRef: auth.credentialRef,
    modelProfile: 'vision',
    loginMode: 'manual',
    usernameLabel: 'Account',
    passwordLabel: 'Password',
    submitLabel: 'Sign in'
  });
});

it.each([
  { state: 'complete' as const, afterStep: 0, sessionId: 'saved-session', readyText: 'Dashboard' },
  {
    ...credential,
    loginMode: 'manual' as const,
    usernameLabel: 'Account',
    passwordLabel: 'Password',
    submitLabel: 'Sign in'
  }
])('does not borrow an assertion model for a deterministic recorded login (%#)', auth => {
  const canvas = {
    nodes: [
      { id: 'open', type: 'openPage' },
      { id: 'check', type: 'naturalCheck', data: { modelProfile: 'check-vision' } }
    ],
    edges: []
  };
  const fields = recordingLoginProposal(canvas, auth, 'recording', 'check').additions[0]!.fields;
  expect(fields.modelProfile).toBeFalsy();
});

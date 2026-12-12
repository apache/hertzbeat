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
import type { RecordedStep } from './browser-actions';

export type RecordingAuthenticationAction =
  'username' | 'password' | 'verification' | 'submit' | 'buttonClick' | 'privateInput';

export type RecordingAuthentication = {
  actions?: RecordingAuthenticationAction[] | undefined;
  afterStep: number;
  state: 'pending' | 'complete' | 'configured';
  sessionId?: string | undefined;
  sessionGeneration?: number | undefined;
  sessionRequestId?: string | undefined;
  sessionName?: string | undefined;
  readyText?: string | undefined;
  credentialRef?: string | undefined;
  credentialBindingRef?: string | undefined;
  loginMode?: 'ai' | 'manual' | undefined;
  usernameLabel?: string | undefined;
  passwordLabel?: string | undefined;
  submitLabel?: string | undefined;
};
export type RecordingCredentialInput = {
  credentialRef: string;
  credentialBindingRef: string;
  readyText: string;
  loginMode: 'ai' | 'manual';
  usernameLabel?: string | undefined;
  passwordLabel?: string | undefined;
  submitLabel?: string | undefined;
};
export const recordingAuthenticationBound = (auth: RecordingAuthentication) =>
  Boolean(auth.sessionId || auth.credentialRef);
export type RecordingSessionInput = { name: string; readyText: string; retentionMinutes: number };

export function recordingImportSteps(recording: {
  steps: RecordedStep[];
  authentication?: RecordingAuthentication | undefined;
}): RecordedStep[] {
  const auth = recording.authentication;
  if (!auth) return recording.steps;
  if (!recordingAuthenticationReady(recording)) throw new Error('inspection.recorder.authentication.required');
  const steps = recording.steps.slice(auth.afterStep);
  return steps;
}

export function recordingAuthenticationReady(recording: {
  steps: RecordedStep[];
  authentication?: RecordingAuthentication | undefined;
}) {
  const auth = recording.authentication;
  if (!auth) return true;
  if (!auth.readyText || auth.afterStep > recording.steps.length) return false;
  if (auth.credentialRef) return auth.state === 'configured' || auth.state === 'complete';
  return auth.state === 'complete' && Boolean(auth.sessionId) && auth.afterStep < recording.steps.length;
}

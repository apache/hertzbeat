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
import type { WorkflowJSON } from '@flowgram.ai/free-layout-editor';
import type { AuthoringProposal } from './authoring';
import { loginProfileRequired } from '../flowgram/login-mode';
import { recordingAuthenticationBound, type RecordingAuthentication } from './recording-authentication';

export function recordingLoginProposal(
  canvas: WorkflowJSON,
  authentication: RecordingAuthentication | undefined,
  id: string,
  checkId: string
): Pick<AuthoringProposal, 'changes' | 'additions'> {
  if (!authentication) return { changes: [], additions: [] };
  if (!recordingAuthenticationBound(authentication) || !authentication.readyText)
    throw new Error('inspection.recorder.authentication.required');
  const { open, login } = authenticationNodes(canvas);
  const check = canvas.nodes.find(node => node.id === checkId);
  const references = authenticationReferences(authentication);
  const fields = {
    ...references,
    readyText: authentication.readyText,
    modelProfile: String(
      (login?.data as { modelProfile?: string })?.modelProfile ||
        (loginProfileRequired(references) && (check?.data as { modelProfile?: string })?.modelProfile) ||
        ''
    )
  };
  if (login)
    return {
      changes: Object.entries(fields).map(([field, value]) => ({ nodeId: login.id, field, value })),
      additions: []
    };
  return {
    changes: [],
    additions: [{ id: `${id}-authentication`, afterNodeId: open.id, type: 'signIn', fields }]
  };
}

function authenticationNodes(canvas: WorkflowJSON) {
  const open = canvas.nodes.find(node => node.type === 'openPage');
  const login = canvas.nodes.find(node => node.type === 'signIn');
  if (!open) throw new Error('inspection.authoring.insertConflict');
  if (login) {
    const incoming = canvas.edges.filter(edge => edge.targetNodeID === login.id);
    if (incoming.length !== 1 || incoming[0]?.sourceNodeID !== open.id)
      throw new Error('inspection.authoring.insertConflict');
  }
  return { open, login };
}

function authenticationReferences(auth: RecordingAuthentication) {
  return {
    sessionRef: auth.sessionId ?? '',
    credentialRef: auth.credentialRef ?? '',
    credentialBindingRef: auth.credentialBindingRef ?? '',
    loginMode: auth.loginMode ?? 'ai',
    usernameLabel: auth.usernameLabel ?? '',
    passwordLabel: auth.passwordLabel ?? '',
    submitLabel: auth.submitLabel ?? ''
  };
}

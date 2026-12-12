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
import { browserReplayParameters } from '../model/recording-replay-support';
import type { WorkflowJSON } from '@flowgram.ai/free-layout-editor';
import { loginMode, savedSessionRef } from './login-mode';
const data = (node?: WorkflowJSON['nodes'][number]) => (node?.data ?? {}) as Record<string, unknown>;
const text = (value: unknown) => (typeof value === 'string' ? value : '');
export function browserPhaseDefinition(canvas: WorkflowJSON, node: WorkflowJSON['nodes'][number]) {
  const open = data(canvas.nodes.find(item => item.type === 'openPage'));
  const login = data(canvas.nodes.find(item => item.type === 'signIn'));
  const own = data(node);
  const sessionRef = savedSessionRef(login);
  const profile = text(own.modelProfile).trim();
  const auth = {
    sessionRef,
    credentialRef: text(login.credentialRef),
    credentialBindingRef: text(login.credentialBindingRef),
    ...(!sessionRef && text(login.credentialRef)
      ? {
          login: {
            mode: loginMode(login) ?? text(login.loginMode),
            readyText: text(login.readyText),
            usernameLabel: text(login.usernameLabel),
            passwordLabel: text(login.passwordLabel),
            submitLabel: text(login.submitLabel)
          }
        }
      : {})
  };
  return {
    type: 'hb.action',
    action: node.type === 'openPage' ? 'browserOpen' : node.type === 'signIn' ? 'browserLogin' : 'browserReady',
    ...(node.type === 'signIn' && profile ? { capability: 'VISION', modelProfile: profile } : {}),
    parameters: {
      url: text(open.targetUrl),
      timeoutMs: Number(own.timeoutMs) || 30000,
      ...(node.type === 'openPage' ? { ...auth, ...browserReplayParameters(open.replayProfile) } : {}),
      ...(node.type === 'pageReady'
        ? {
            readyText: text(own.readyText),
            readySelector: text(own.readySelector),
            readyRequestPath: text(own.readyRequestPath)
          }
        : {}),
      steps: []
    },
    inputs: Object.fromEntries(
      Object.keys((canvas as { variables?: object }).variables ?? {}).map(key => [key, ['start', key]])
    ),
    outputSchema: {
      type: 'object',
      properties: { passed: { type: 'boolean' }, artifactRef: { type: 'string' }, durationMs: { type: 'integer' } },
      required: ['passed', 'artifactRef', 'durationMs'],
      additionalProperties: false
    }
  };
}

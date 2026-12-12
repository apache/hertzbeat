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
import { workflowExecutionOptions } from './workflow-execution-options';
import { validateWorkflowReadiness } from './workflow-readiness';
import { loginMode, loginProfileRequired, managedLogin, savedSessionRef } from '../flowgram/login-mode';
import { compileBrowserAssertion, visualExtraction } from './browser-assertion';
import { hasPrecedingModelActions } from '../flowgram/browser-check-groups';

/** Drafts may be incomplete; admission must reject missing configuration before making write requests. */
export function validateWorkflowExecution(canvas: WorkflowJSON) {
  for (const node of canvas.nodes.filter(node => node.type === 'signIn')) {
    validateLogin((node.data ?? {}) as Record<string, unknown>);
  }
  validateWorkflowReadiness(canvas);
  validateBrowserAssertions(canvas);
  return workflowExecutionOptions(canvas);
}

function validateLogin(data: Record<string, unknown>) {
  if (savedSessionRef(data)) return;
  const reference = typeof data.credentialRef === 'string' ? data.credentialRef.trim() : '';
  if (!reference || reference === 'cred:') throw new Error('LOGIN_REFERENCE_REQUIRED');
  if (managedLogin(data)) {
    const mode = loginMode(data);
    if (!mode) throw new Error('LOGIN_FIELDS_INVALID');
    const fields = mode === 'manual' ? ['readyText', 'usernameLabel', 'passwordLabel', 'submitLabel'] : ['readyText'];
    if (fields.some(key => !configured(data[key]))) throw new Error('LOGIN_LOCATOR_REQUIRED');
  }
  if (loginProfileRequired(data) && !configured(data.modelProfile)) throw new Error('MODEL_PROFILE_REQUIRED');
}

function validateBrowserAssertions(canvas: WorkflowJSON) {
  for (const node of canvas.nodes.filter(node => node.type === 'naturalCheck')) {
    const data = (node.data ?? {}) as Record<string, unknown>;
    compileBrowserAssertion(data);
    if (!configured(data.modelProfile) && (visualExtraction(data) || hasPrecedingModelActions(canvas, node.id)))
      throw new Error('MODEL_PROFILE_REQUIRED');
  }
}

const configured = (value: unknown) => typeof value === 'string' && Boolean(value.trim());

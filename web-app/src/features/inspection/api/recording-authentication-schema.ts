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
import { z } from 'zod';
import { MAX_RECORDED_ACTIONS } from '../model/browser-step-budget';
import type { RecordingAuthentication } from '../model/recording-authentication';
import { hasRecordedUrlParameters } from '../model/browser-actions';

export const recordingAuthenticationSchema = z
  .object({
    afterStep: z.number().int().min(0).max(MAX_RECORDED_ACTIONS),
    state: z.enum(['pending', 'complete']),
    actions: z
      .array(z.enum(['username', 'password', 'verification', 'submit', 'buttonClick', 'privateInput']))
      .max(32)
      .optional()
  })
  .strict();

export const savedRecordingAuthenticationSchema = recordingAuthenticationSchema
  .extend({
    state: z.enum(['pending', 'complete', 'configured']),
    credentialRef: z
      .string()
      .regex(/^cred:[a-f0-9-]{36}@[1-9][0-9]{0,6}$/)
      .optional(),
    credentialBindingRef: z
      .string()
      .regex(/^(?:grant:[a-f0-9-]{36})?$/)
      .optional(),
    loginMode: z.enum(['ai', 'manual']).optional(),
    usernameLabel: z
      .string()
      .max(500)
      .refine(value => !hasRecordedUrlParameters(value))
      .optional(),
    passwordLabel: z
      .string()
      .max(500)
      .refine(value => !hasRecordedUrlParameters(value))
      .optional(),
    submitLabel: z
      .string()
      .max(500)
      .refine(value => !hasRecordedUrlParameters(value))
      .optional(),
    sessionId: z.string().uuid().optional(),
    sessionGeneration: z.number().int().positive().optional(),
    sessionRequestId: z.string().uuid().optional(),
    sessionName: z
      .string()
      .min(1)
      .max(100)
      .refine(value => !hasRecordedUrlParameters(value))
      .optional(),
    readyText: z
      .string()
      .min(1)
      .max(500)
      .refine(value => !hasRecordedUrlParameters(value))
      .optional()
  })
  .strict()
  .refine(value => {
    const credentialFields = [
      value.credentialRef,
      value.credentialBindingRef,
      value.loginMode,
      value.usernameLabel,
      value.passwordLabel,
      value.submitLabel
    ];
    if (value.credentialRef) return validCredentialMetadata(value);
    if (value.state === 'configured' || credentialFields.some(field => field !== undefined)) return false;
    const fields = [
      value.sessionId,
      value.sessionGeneration,
      value.sessionRequestId,
      value.sessionName,
      value.readyText
    ];
    return fields.every(field => field === undefined) || (value.state === 'complete' && fields.every(Boolean));
  }) satisfies z.ZodType<RecordingAuthentication>;

function validCredentialMetadata(value: RecordingAuthentication) {
  const labels = [value.usernameLabel, value.passwordLabel, value.submitLabel];
  return (
    (value.state === 'complete' || value.state === 'configured') &&
    Boolean(value.readyText?.trim()) &&
    value.credentialBindingRef !== undefined &&
    Boolean(value.loginMode) &&
    [value.sessionId, value.sessionGeneration, value.sessionRequestId, value.sessionName].every(
      field => field === undefined
    ) &&
    (value.loginMode === 'manual' ? labels.every(label => Boolean(label?.trim())) : labels.every(label => !label))
  );
}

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
import { apiMessageGet, apiMessagePostWithErrorEnvelope } from '@/core/http/api-message';
import type { BrowserSessionWrite, OperatorInput } from '../model/browser-session-contract';
const endpoint = '/api/browser-sessions';
const operatorPath = (id: string) => `${endpoint}/operators/${encodeURIComponent(id)}`;
const opened = z.strictObject({ id: z.string().regex(/^[A-Za-z0-9_-]+$/), expiresAt: z.number().int() });
const dimension = z.number().int().positive();
const commandReply = z.strictObject({
  image: z.base64().min(1).optional(),
  width: dimension.optional(),
  height: dimension.optional(),
  origin: z
    .url({ protocol: /^https?$/ })
    .transform(value => new URL(value).origin)
    .optional(),
  desktop: z
    .strictObject({
      provider: z.literal('neko'),
      serverUrl: z.string(),
      sessionId: z.string().min(1).max(200),
      width: dimension,
      height: dimension
    })
    .optional()
});
// Both the settings page and the editor pass just the operator ID to the panel.
// Keep only its binding here, for the lifetime of this tab's open attempt.
type OperatorBinding = { clientId: string; expiresAt: number; desktopOnly: boolean };
const operators = new Map<string, OperatorBinding>();
export const browserOperatorBinding = (id: string): Readonly<OperatorBinding> | undefined => operators.get(id);
export const forgetBrowserOperator = (id: string) => operators.delete(id);
const session = z
  .object({
    id: z.string(),
    name: z.string(),
    loginUrl: z.string(),
    targetOrigin: z.string(),
    readyText: z.string(),
    authOrigins: z.array(z.string()),
    credentialRef: z.string(),
    credentialBindingRef: z.string().default(''),
    retentionMinutes: z.number(),
    generation: z.number(),
    status: z.enum(['NEEDS_LOGIN', 'READY', 'AUTH_REQUIRED', 'REVOKED']),
    checkedAt: z.number().nullish(),
    validUntil: z.number().nullish(),
    issueSequence: z.number(),
    issueCode: z.string().nullish()
  })
  .strict();
export const parseBrowserSessions = (value: unknown) =>
  z
    .object({ encryptionReady: z.boolean(), sessions: z.array(session) })
    .strict()
    .parse(value);
export const loadBrowserSessions = () => apiMessageGet(endpoint).then(parseBrowserSessions);
export const createBrowserSession = (write: BrowserSessionWrite) =>
  apiMessagePostWithErrorEnvelope(endpoint, write).then(value => session.parse(value));
export const revokeBrowserSession = (id: string) =>
  apiMessagePostWithErrorEnvelope(`${endpoint}/${encodeURIComponent(id)}/revoke`, {});
export async function openBrowserSession(id: string) {
  const clientId = crypto.randomUUID();
  const value = await apiMessagePostWithErrorEnvelope(`${endpoint}/${encodeURIComponent(id)}/open`, { clientId });
  const result = opened.parse(value);
  operators.set(result.id, { clientId, expiresAt: result.expiresAt, desktopOnly: false });
  return result;
}
export async function operatorCommand(id: string, input: OperatorInput) {
  const operator = operators.get(id);
  if (!operator || operator.expiresAt <= Date.now()) throw new Error('OPERATOR_NOT_FOUND');
  if (operator.desktopOnly && input.type !== 'frame') throw new Error('INVALID_OPERATOR_INPUT');
  const path = operatorPath(id);
  const body = input.type === 'frame' ? { type: 'frame', clientId: operator.clientId } : input;
  const value = await apiMessagePostWithErrorEnvelope(path + '/command', body);
  if (operators.get(id) !== operator || operator.expiresAt <= Date.now()) throw new Error('OPERATOR_NOT_FOUND');
  return parseOperatorReply(value, operator, path + '/desktop/' + operator.clientId, input.type);
}
function parseOperatorReply(
  value: unknown,
  operator: OperatorBinding,
  desktopUrl: string,
  type: OperatorInput['type']
) {
  if (value && typeof value === 'object' && 'desktop' in value) operator.desktopOnly = true;
  const result = commandReply.parse(value);
  if (operator.desktopOnly) {
    if (result.image || result.desktop?.serverUrl !== desktopUrl) {
      throw new Error('OPERATOR_UNAVAILABLE');
    }
  } else if (type === 'frame' && !result.image && Object.keys(result).length > 0) {
    // An empty successful frame is the worker's acknowledgement while its first document opens.
    throw new Error('OPERATOR_UNAVAILABLE');
  }
  return result;
}
export const finishBrowserSession = (id: string) =>
  apiMessagePostWithErrorEnvelope(operatorPath(id) + '/finish', {}).then(value => session.parse(value));
export const cancelBrowserSession = (id: string) => apiMessagePostWithErrorEnvelope(operatorPath(id) + '/cancel', {});

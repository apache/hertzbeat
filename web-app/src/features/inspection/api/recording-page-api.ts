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
import { ApiMessageError, apiMessagePostWithErrorEnvelope } from '@/core/http/api-message';
import type { RecordingPageFrame, RecordingPageReply, RecordingPageRequest } from '../model/recording-page-protocol';
import { recordingWorkspacePath } from './recording-workspace-api';

const identifier = z.string().regex(/^[A-Za-z0-9-]{1,64}$/);
const lease = z.string().regex(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
const sequence = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const reply = z
  .object({
    frame: z
      .object({
        id: identifier,
        leaseId: lease,
        interactive: z.literal(true),
        credentialFillSupported: z.boolean().optional(),
        sequence: sequence.min(1),
        width: z.number().int().min(1).max(4096),
        height: z.number().int().min(1).max(4096),
        image: z
          .string()
          .max(400000)
          .regex(/^[A-Za-z0-9+/]+={0,2}$/),
        buttons: z.array(z.never()).max(0).optional(),
        inputs: z.array(z.never()).max(0).optional()
      })
      .nullish(),
    inputSequence: sequence.nullish(),
    assertionTarget: z
      .object({ selector: z.string().max(500).optional(), text: z.string().max(500).optional() })
      .strict()
      .nullish(),
    selection: z
      .object({
        token: lease,
        label: z.string().max(200),
        options: z
          .array(z.object({ label: z.string().max(200), value: z.string().max(500), disabled: z.boolean() }))
          .max(100)
      })
      .nullish(),
    error: z.string().max(100).nullish()
  })
  .strict() satisfies z.ZodType<RecordingPageReply>;

export async function recordingPageCommand(
  recordingId: string,
  clientId: string,
  scope: string,
  request: RecordingPageRequest,
  signal: AbortSignal
): Promise<RecordingPageReply> {
  const value = await apiMessagePostWithErrorEnvelope(
    `${recordingWorkspacePath(recordingId)}/page`,
    { clientId, scope, id: crypto.randomUUID(), ...request },
    { signal, timeoutMs: 10000 }
  );
  const parsed = reply.parse(value);
  if (parsed.error) throw new ApiMessageError(parsed.error, { data: parsed });
  return parsed;
}

export function recordingPageUnsupported(error: unknown) {
  if (!(error instanceof ApiMessageError)) return false;
  if (error.status === 405 || error.status === 501) return true;
  // A missing route on an older Manager is distinct from its structured missing workspace or owner.
  return (
    error.status === 404 &&
    (error.data === undefined || error.data === null) &&
    ['Invalid API response', 'Not Found', 'Request failed with status 404'].includes(error.message)
  );
}

const fillReceipt = z.object({ filled: z.literal(true) }).strict();
export async function fillRecordingCredential(
  id: string,
  clientId: string,
  expectedRevision: number,
  frame: Pick<RecordingPageFrame, 'id' | 'leaseId'>
) {
  try {
    const value = await apiMessagePostWithErrorEnvelope(
      `${recordingWorkspacePath(id)}/credential/fill`,
      { clientId, expectedRevision, requestId: crypto.randomUUID(), frameId: frame.id, leaseId: frame.leaseId },
      { timeoutMs: 15000 }
    );
    if (fillReceipt.safeParse(value).success) return;
  } catch (failure) {
    if (failure instanceof ApiMessageError && /^[A-Z][A-Z0-9_]+$/.test(failure.message)) throw failure;
  }
  throw new Error('RECORDING_FILL_UNCONFIRMED');
}

export function recordingPageFailure(error: unknown) {
  const code =
    error instanceof ApiMessageError && /^[A-Z][A-Z0-9_]*$/.test(error.message) ? error.message : 'DISCONNECTED';
  const retry =
    !(error instanceof ApiMessageError && [401, 403, 404, 410].includes(error.status ?? 0)) &&
    [
      'DISCONNECTED',
      'WORKSPACE_BUSY',
      'WORKSPACE_STALE_FRAME',
      'WORKSPACE_FRAME_UNAVAILABLE',
      'WORKSPACE_INPUT_SEQUENCE',
      'WORKSPACE_ACTION_UNCONFIRMED'
    ].includes(code);
  return { code, retry };
}

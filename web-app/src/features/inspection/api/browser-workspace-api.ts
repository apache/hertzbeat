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
import { recordingOriginSchema } from './recording-origin-schema';
import type { CaptureOriginInput } from '../model/browser-workspace';
import { ApiMessageError, apiMessageGet, apiMessagePostWithErrorEnvelope } from '@/core/http/api-message';
import type { RecordedStep } from '../model/browser-recording';
import type { WorkspaceFrame, WorkspaceReply, WorkspaceAction, WorkspaceDesktop } from '../model/browser-workspace';
import { MAX_RECORDED_ACTIONS } from '../model/browser-step-budget';
import { recordedStepSchema } from './browser-action-schema';
import { recordingAuthenticationSchema } from './recording-authentication-schema';

const recordingFailure = z.enum([
  'WORKSPACE_RECORDING_LIMIT',
  'WORKSPACE_RECORDING_UNSUPPORTED',
  'WORKSPACE_RECORDING_LOGIN_REQUIRED',
  'WORKSPACE_RECORDING_INCOMPLETE',
  'PAGE_LOAD_FAILED'
]);
const frame = z.object({
  id: z.string().max(64),
  image: z
    .string()
    .max(400000)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/),
  width: z.number().int().positive().max(4096),
  height: z.number().int().positive().max(4096),
  buttons: z
    .array(
      z.object({
        target: z.string().max(200),
        x: z.number().nonnegative(),
        y: z.number().nonnegative(),
        width: z.number().positive(),
        height: z.number().positive()
      })
    )
    .max(30),
  inputs: z
    .array(z.object({ target: z.string().regex(/^[a-f0-9-]{36}$/), label: z.string().min(1).max(200) }).strict())
    .max(20)
    .optional()
}) satisfies z.ZodType<WorkspaceFrame>;
const reply = z.object({
  recordingBoundary: z
    .object({
      state: z.enum(['pending', 'active']),
      origin: recordingOriginSchema,
      documentId: z.string().min(1).max(128),
      afterStep: z.number().int().nonnegative().max(MAX_RECORDED_ACTIONS)
    })
    .strict()
    .optional(),
  desktop: z
    .object({
      provider: z.literal('neko'),
      sessionId: z.string().min(1).max(200),
      serverUrl: z
        .string()
        .regex(
          /^\/api\/inspection-workflows\/runs\/[A-Za-z0-9-]{1,64}\/browser-workspaces\/(?:[A-Za-z0-9:_-]|%3[Aa]){1,600}\/desktop\/[A-Za-z0-9-]{1,64}$/
        ),
      width: z.number().int().positive().max(4096),
      height: z.number().int().positive().max(4096)
    })
    .strict()
    .nullish(),
  authentication: z
    .object({
      state: z.enum(['pending', 'input', 'check', 'resumed']),
      fields: z
        .array(
          z.object({ id: z.string().regex(/^[a-f0-9-]{36}$/), kind: z.enum(['account', 'password', 'code']) }).strict()
        )
        .max(3),
      canSubmit: z.boolean().optional()
    })
    .strict()
    .nullish(),
  steps: z.array(z.unknown()).max(MAX_RECORDED_ACTIONS).nullish(),
  recordingAuthentication: recordingAuthenticationSchema.optional(),
  error: z.string().nullish(),
  recordingError: z.enum(['WORKSPACE_BUSY', ...recordingFailure.options]).optional(),
  frame: frame.nullish(),
  leaseExpiresAt: z.number().nullish()
}) satisfies z.ZodType<WorkspaceReply>;
export const parseWorkspaceReply = (value: unknown): WorkspaceReply => reply.parse(value);
const recordedSteps = z.array(recordedStepSchema).min(1).max(MAX_RECORDED_ACTIONS);
export const parseRecordedSteps = (value: unknown): RecordedStep[] => recordedSteps.parse(value);
export function workspaceFailureAuthentication(error: unknown) {
  if (!(error instanceof ApiMessageError) || error.status !== 409) return undefined;
  const diagnostic = reply.safeParse(error.data);
  return diagnostic.success ? (diagnostic.data.authentication ?? undefined) : undefined;
}
export function workspaceRecordingInterrupted(error: unknown) {
  if (!(error instanceof ApiMessageError) || error.status !== 409) return true;
  const diagnostic = reply.safeParse(error.data);
  return (
    !diagnostic.success ||
    !['WORKSPACE_RECORDING_LIMIT', 'WORKSPACE_STALE_FRAME', 'WORKSPACE_SENSITIVE', 'WORKSPACE_BUSY'].includes(
      diagnostic.data.error ?? ''
    )
  );
}
export function workspaceImageRejection(error: unknown) {
  if (!(error instanceof ApiMessageError) || error.status !== 409) return undefined;
  const diagnostic = reply.safeParse(error.data);
  if (!diagnostic.success) return undefined;
  const code = diagnostic.data.error;
  return [
    'WORKSPACE_SENSITIVE',
    'WORKSPACE_RECORDING_LIMIT',
    'WORKSPACE_RECORDING_LOGIN_REQUIRED',
    'WORKSPACE_RECORDING_UNSUPPORTED'
  ].includes(code ?? '')
    ? code
    : undefined;
}
export function workspaceRecordingFailure(error: unknown): WorkspaceReply | undefined {
  if (!(error instanceof ApiMessageError) || error.status !== 409) return undefined;
  const diagnostic = reply.safeParse(error.data);
  const code = diagnostic.success ? (diagnostic.data.error ?? diagnostic.data.recordingError) : undefined;
  return code && (code === 'WORKSPACE_SENSITIVE' || Object.hasOwn(recordingFailure.enum, code))
    ? { error: code, steps: [] }
    : undefined;
}
export const workspaceCommandError = (error: unknown) =>
  workspaceRecordingFailure(error)?.error ?? (error instanceof ApiMessageError ? error.message : 'DISCONNECTED');
export function workspaceOwnershipLost(error: unknown) {
  return (
    error instanceof ApiMessageError &&
    ([401, 403, 410].includes(error.status ?? 0) ||
      [
        'WORKSPACE_CLOSED',
        'WORKSPACE_NOT_FOUND',
        'WORKSPACE_OWNER_REQUIRED',
        'WORKSPACE_OWNER_CONFLICT',
        'RECORDING_DOCUMENT_CONFLICT'
      ].includes(error.message))
  );
}
export function workspaceTransientFailure(error: unknown) {
  return (
    error instanceof ApiMessageError &&
    error.status === 409 &&
    ['WORKSPACE_BUSY', 'WORKSPACE_STALE_FRAME'].includes(workspaceCommandError(error) ?? '')
  );
}
export function sameWorkspaceDesktop(current: WorkspaceDesktop | undefined, next: WorkspaceDesktop | null | undefined) {
  return Boolean(
    current &&
    next &&
    current.provider === next.provider &&
    current.sessionId === next.sessionId &&
    current.serverUrl === next.serverUrl
  );
}
export function workspaceBusyFrameContinues(error: unknown, current: WorkspaceDesktop | undefined) {
  if (!current || !(error instanceof ApiMessageError) || error.status !== 409) return false;
  const diagnostic = reply.safeParse(error.data);
  if (!diagnostic.success || diagnostic.data.authentication || !Array.isArray(diagnostic.data.steps)) return false;
  const { error: code, recordingError, desktop } = diagnostic.data;
  return code
    ? code === 'WORKSPACE_BUSY' && !recordingError && !desktop
    : recordingError === 'WORKSPACE_BUSY' && sameWorkspaceDesktop(current, desktop);
}
export function workspaceRecordingContinues(value: WorkspaceReply, current: WorkspaceDesktop | undefined) {
  return confirmedRecorderFailure(value) && sameWorkspaceDesktop(current, value.desktop);
}
export function workspaceLegacyRecordingDiagnostic(value: WorkspaceReply, observedDesktop: boolean) {
  return !observedDesktop && !value.desktop && Boolean(value.frame) && confirmedRecorderFailure(value);
}
function confirmedRecorderFailure(value: WorkspaceReply) {
  return (
    !value.error &&
    !value.authentication &&
    Array.isArray(value.steps) &&
    value.steps.length === 0 &&
    Object.hasOwn(recordingFailure.enum, value.recordingError ?? '')
  );
}
const path = (runId: string) => `/api/inspection-workflows/runs/${encodeURIComponent(runId)}/browser-workspaces`;
export const loadBrowserWorkspaces = (runId: string) =>
  apiMessageGet(path(runId)).then(value => z.array(z.string()).max(8).parse(value));
export const browserWorkspaceCommand = (
  runId: string,
  scope: string,
  clientId: string,
  action: WorkspaceAction,
  target?: string,
  frameId?: string,
  value?: string,
  capture?: CaptureOriginInput
): Promise<WorkspaceReply> =>
  apiMessagePostWithErrorEnvelope(
    `${path(runId)}/${encodeURIComponent(scope)}/commands`,
    {
      clientId,
      id: crypto.randomUUID(),
      action,
      ...(action === 'record' ? { originAware: true } : {}),
      ...(action === 'captureOrigin' ? capture : {}),
      ...(target ? { target } : {}),
      ...(frameId ? { frameId } : {}),
      ...(['authInput', 'input'].includes(action) ? { value } : {})
    },
    { timeoutMs: 125000 }
  ).then(value => reply.parse(value));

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
import type { QueryClient } from '@tanstack/react-query';
import { ApiMessageError } from '@/core/http/api-message';
import { loadRecordingScopes, recordingCommand, parseRecordingRecovery } from '../api/recording-workspace-api';
import { workspaceRecordingContinues, workspaceTransientFailure } from '../api/browser-workspace-api';
import { inspectionQueryKeys as keys } from '../model/inspection-query-keys';
import type { RecordingDraft, RecordingRecovery } from '../model/recording-workspace';
import type { WorkspaceDesktop, WorkspaceFrame } from '../model/browser-workspace';
import type { browserWorkspaceCommand } from '../api/browser-workspace-api';
import { bindPageCheckpoint, samePageLease, type PageStamp } from './browser-workspace-frame-recovery';

export type RecordingBrowserOptions = {
  owner: string;
  id: string;
  clientId: string;
  draft: RecordingDraft;
  writable: boolean;
  mayWrite?: () => boolean;
  capturePaused?: () => boolean;
  remember: (value: RecordingRecovery) => void;
  clear: () => void;
  unresolved: () => boolean;
  retained: () => RecordingRecovery | undefined;
  fenced: () => void;
};
export function recordingBrowserCommand(context: DispatchContext, args: Parameters<typeof browserWorkspaceCommand>) {
  const [, scope, clientId, action, target, frameId, value, capture] = args;
  return dispatch(context, {
    scope,
    clientId,
    action,
    target,
    frameId,
    value,
    ...(action === 'record' ? { originAware: true } : {}),
    ...(action === 'captureOrigin' ? capture : {})
  });
}
export async function loadRecordingBrowserScopes(
  id: string,
  scope: string,
  interrupted: () => void,
  generation: { current: number }
) {
  const revision = generation.current;
  try {
    const scopes = await loadRecordingScopes(id);
    if (revision === generation.current && scope && !scopes.includes(scope)) interrupted();
    return scopes;
  } catch (failure) {
    if (revision === generation.current) interrupted();
    throw failure;
  }
}
type DispatchContext = {
  owner: string;
  id: string;
  client: QueryClient;
  generation: { current: number };
  options: RecordingBrowserOptions;
  draft: RecordingDraft;
  frame: WorkspaceFrame | undefined;
  checkpoint: () => PageStamp | undefined;
  desktop: () => WorkspaceDesktop | undefined;
  interrupted: () => void;
};
type CommandInput = Omit<Parameters<typeof recordingCommand>[1], 'id'>;

async function dispatch(context: DispatchContext, input: CommandInput) {
  const { options, draft } = context;
  admitRecordingCommand(options);
  // A late scope read from before takeover must not write recovery for the new capture.
  if (input.action === 'take') context.generation.current++;
  const generation = context.generation.current;
  if (['tap', 'input', 'authInput', 'authSubmit', 'resume', 'record', 'stop', 'release'].includes(input.action))
    options.remember(pendingRecovery(draft, context.frame, input));
  try {
    const result = await requestRecordingCommand(context, input, generation);
    if (
      ['record', 'stop', 'frame'].includes(input.action) &&
      workspaceRecordingContinues(result.reply, context.desktop())
    ) {
      retainConfirmedCapture(options, draft, result.draft);
      return result.reply;
    }
    if (captureRejected(input.action, result.reply.error))
      throw new ApiMessageError('WORKSPACE_COMMAND_REJECTED', { status: 409 });
    rejectRecordingFailure(options, result);
    options.clear();
    return result.reply;
  } catch (failure) {
    if (generation !== context.generation.current) throw failure;
    if (failure instanceof Error && failure.message === 'RECORDING_DOCUMENT_CONFLICT') {
      options.fenced();
      // A rejected read did not submit input or interrupt the new writer's capture.
      if (input.action === 'frame') throw failure;
    }
    if (retryableCommand(input.action, failure)) options.clear();
    else context.interrupted();
    throw failure;
  }
}
async function requestRecordingCommand(context: DispatchContext, input: CommandInput, generation: number) {
  const id = crypto.randomUUID();
  const issued = input.action === 'frame' ? context.checkpoint() : undefined;
  const result = await recordingCommand(context.id, { ...input, id });
  if (generation !== context.generation.current) throw new DOMException('Workspace changed', 'AbortError');
  const saved = context.client.setQueryData<RecordingDraft>(keys.recording(context.owner, context.id), current =>
    current && current.revision > result.draft.revision ? current : result.draft
  );
  const page = issued && context.checkpoint();
  if (issued && page && samePageLease(issued, page) && confirmsRecordingFrame(saved, context.draft, id, input.scope))
    return { ...result, reply: bindPageCheckpoint(result.reply, page) };
  return result;
}
function confirmsRecordingFrame(
  saved: RecordingDraft | undefined,
  previous: RecordingDraft,
  id: string,
  scope: string
) {
  const recording = saved?.content.recording;
  return (
    saved?.id === previous.id &&
    recording?.lastCommandId === id &&
    recording.phase === 'recording' &&
    recording.direct?.state === 'started' &&
    recording.runId === previous.content.recording.runId &&
    recording.scope === scope
  );
}
function captureRejected(action: string, code: string | null | undefined) {
  return action === 'captureOrigin' && code === 'WORKSPACE_COMMAND_REJECTED';
}
function retryableCommand(action: string, failure: unknown) {
  return (
    workspaceTransientFailure(failure) ||
    (failure instanceof ApiMessageError && captureRejected(action, failure.message))
  );
}
function retainConfirmedCapture(options: RecordingBrowserOptions, previous: RecordingDraft, current: RecordingDraft) {
  const value = current.content.recording;
  const steps = value.captureSteps.length
    ? value.captureSteps
    : previous.content.recording.phase === 'recording'
      ? previous.content.recording.captureSteps
      : [];
  options.clear();
  if (steps.length) options.remember({ ...recordingRecovery(current), steps });
}
function admitRecordingCommand(options: RecordingBrowserOptions) {
  if (!(options.mayWrite?.() ?? options.writable))
    throw new ApiMessageError('RECORDING_DOCUMENT_CONFLICT', { status: 409 });
  if (options.unresolved()) throw new ApiMessageError('RECORDING_RECOVERY_REQUIRED', { status: 409 });
}
function rejectRecordingFailure(
  options: RecordingBrowserOptions,
  result: Awaited<ReturnType<typeof recordingCommand>>
) {
  const code = result.reply.error ?? result.reply.recordingError;
  if (!code) return;
  const failure = new ApiMessageError(code, { status: 409, data: result.reply });
  if (!workspaceTransientFailure(failure)) options.remember(recordingRecovery(result.draft, true));
  throw failure;
}
function pendingRecovery(draft: RecordingDraft, frame: WorkspaceFrame | undefined, input: CommandInput) {
  const value = recordingRecovery(draft, true);
  if (draft.content.recording.phase !== 'recording') return value;
  const field = frame?.inputs?.find(item => item.target === input.target);
  if (input.action === 'input' && field)
    return parseRecordingRecovery({
      ...value,
      pendingStep: {
        type: 'input',
        target: field.label,
        value: input.value,
        locator: { kind: 'label', name: field.label }
      }
    });
  if (input.action === 'tap' && input.target)
    return parseRecordingRecovery({ ...value, pendingStep: { type: 'tap', target: input.target } });
  return value;
}
export function recordingRecovery(draft: RecordingDraft, outcomeUnknown = false): RecordingRecovery {
  const value = draft.content.recording;
  return parseRecordingRecovery({
    revision: draft.revision,
    steps:
      ['recording', 'interrupted'].includes(value.phase) && value.captureSteps.length
        ? value.captureSteps
        : value.steps,
    targetNodeId: value.targetNodeId,
    scope: value.scope,
    ...(outcomeUnknown ? { outcomeUnknown } : {})
  });
}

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
import { buildInspectionRecordingPath } from '@/shared/navigation/app-paths';
import { acknowledgeRecording, createRecording, loadRecording } from '../api/recording-workspace-api';
import { loadWorkflow } from '../api/workflow-api';
import { inspectionQueryKeys as keys } from '../model/inspection-query-keys';
import type { EditorCheckpoint, EditorContent } from '../model/editor-checkpoint';
import type { AuthoringDraft, AuthoringTransaction } from '../model/authoring';
import type { RecordingDraft } from '../model/recording-workspace';
import type { RecordingSource } from '../model/recording-tab';
import { prepareRecordingReturn } from '../model/recording-return';
import { createEditorCheckpointWriter } from './editor-checkpoint-writer';

export type RecordingTabOptions = {
  workflowId: string | undefined;
  showWorkspace: (path: string) => void;
  version: number;
  content: () => EditorContent;
  snapshot: () => AuthoringDraft;
  blocked: () => boolean;
  accept: (transaction: AuthoringTransaction, version: number, checkId: string) => void;
  imported: (checkpoint: AuthoringDraft) => void;
};
type Ref<T> = { current: T };
type Writer = ReturnType<typeof createEditorCheckpointWriter>;
export type RecordingCreateAttempt = {
  checkpoint: EditorCheckpoint;
  requestId: string;
  runId: string;
  createdId?: string;
};
type Context = {
  owner: string;
  client: QueryClient;
  latest: Ref<RecordingTabOptions>;
  source: {
    candidate: RecordingDraft | undefined;
    retained?: RecordingSource[];
    remember: (id: string, runId: string) => void;
  };
  writeSource: Ref<Writer>;
  writeImport: Ref<{ returnId: string; write: Writer } | undefined>;
  attempt: Ref<RecordingCreateAttempt | undefined>;
  imported: Ref<{ returnId: string; checkpointId: string } | undefined>;
  active: Ref<boolean>;
  run: (operation: () => Promise<void>) => Promise<void>;
};
export function openRecordingTab(context: Context, runId: string) {
  if (context.active.current || context.latest.current.blocked()) return Promise.resolve();
  const { showWorkspace } = context.latest.current;
  return context.run(async () => {
    const created = await recordingForRun(context, runId);
    showWorkspace(buildInspectionRecordingPath(created.id));
  });
}
async function recordingForRun(context: Context, runId: string): Promise<RecordingDraft> {
  const pending = context.attempt.current;
  if (pending && pending.runId !== runId) {
    try {
      await completeCreation(context);
    } catch {
      throw new Error('inspection.recorder.pendingCreation');
    }
  }
  if (context.attempt.current) return completeCreation(context);
  const existing = context.source.candidate;
  if (existing?.content.recording.runId === runId) return existing;
  const hint = context.source.retained?.find(value => value.runId === runId);
  if (hint) {
    const retained = await loadRecording(hint.id);
    if (
      retained.content.recording.runId !== runId ||
      retained.workflowId !== (context.latest.current.workflowId ?? null)
    )
      throw new Error('inspection.recorder.conflict');
    rememberCreation(context, retained);
    return retained;
  }
  const options = context.latest.current;
  const checkpoint = await context.writeSource.current({
    editorSessionId: crypto.randomUUID(),
    workflowId: options.workflowId,
    baseDraftVersion: options.version,
    content: structuredClone(options.content())
  });
  context.attempt.current = { checkpoint, requestId: crypto.randomUUID(), runId };
  return completeCreation(context);
}
async function completeCreation(context: Context) {
  const attempt = context.attempt.current!;
  const { checkpoint, requestId, runId } = attempt;
  const created = attempt.createdId
    ? await loadRecording(attempt.createdId)
    : await createRecording(checkpoint.id, checkpoint.revision, runId, requestId);
  if (
    created.content.recording.runId !== runId ||
    created.content.recording.sourceCheckpointId !== checkpoint.id ||
    created.content.recording.sourceRevision !== checkpoint.revision
  )
    throw new Error('inspection.recorder.conflict');
  attempt.createdId = created.id;
  rememberCreation(context, created);
  context.attempt.current = undefined;
  context.writeSource.current = createEditorCheckpointWriter();
  return created;
}
export function rememberCreation(context: Context, created: RecordingDraft) {
  context.source.remember(created.id, created.content.recording.runId);
  context.client.setQueryData(keys.recording(context.owner, created.id), created);
}
export async function importReturnedRecording(context: Context) {
  const candidate = context.source.candidate;
  if (!candidate) return;
  const returned = await loadRecording(candidate.id);
  const receipt = returned.content.recording.returnId;
  if (receipt !== candidate.content.recording.returnId) throw new Error('inspection.authoring.conflict');
  const previous = context.imported.current;
  if (previous && previous.returnId === receipt) {
    await acknowledge(context, candidate.id, previous.returnId, previous.checkpointId);
    return;
  }
  const options = context.latest.current;
  if (returned.content.recording.phase === 'imported') {
    context.client.setQueryData(keys.recording(context.owner, candidate.id), returned);
    throw new Error('inspection.recorder.restoreImportRequired');
  }
  if (options.workflowId && (await loadWorkflow(options.workflowId)).draftVersion !== returned.baseDraftVersion)
    throw new Error('inspection.authoring.conflict');
  const next = prepareRecordingReturn(returned, context.latest.current.snapshot(), context.latest.current.version);
  if (!context.writeImport.current || context.writeImport.current.returnId !== receipt)
    context.writeImport.current = { returnId: receipt!, write: createEditorCheckpointWriter() };
  const saved = await context.writeImport.current.write({
    editorSessionId: crypto.randomUUID(),
    workflowId: options.workflowId,
    baseDraftVersion: returned.baseDraftVersion,
    content: {
      ...next.after,
      nodeId: returned.content.recording.targetNodeId,
      ...(returned.content.viewport ? { viewport: returned.content.viewport } : {}),
      ...(returned.content.authoring ? { authoring: returned.content.authoring } : {})
    }
  });
  prepareRecordingReturn(returned, context.latest.current.snapshot(), context.latest.current.version);
  await acknowledge(context, candidate.id, receipt!, saved.id);
  context.latest.current.accept(next, returned.baseDraftVersion, returned.content.recording.targetNodeId);
  context.imported.current = { returnId: receipt!, checkpointId: saved.id };
  context.latest.current.imported(next.after);
}
async function acknowledge(context: Context, id: string, receipt: string, checkpoint: string) {
  try {
    context.client.setQueryData(keys.recording(context.owner, id), await acknowledgeRecording(id, receipt, checkpoint));
  } catch {
    throw new Error('inspection.recorder.receiptPending');
  }
}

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
import { loadEditorCheckpoint, saveEditorCheckpoint } from '../api/editor-checkpoint-api';
import type { EditorCheckpoint } from '../model/editor-checkpoint';

type Write = Parameters<typeof saveEditorCheckpoint>[0];
export type EditorCheckpointWrite = Omit<Write, 'createRequestId'>;
type WriterState = {
  uncertain: Write | undefined;
  acknowledged: EditorCheckpoint | undefined;
  createRequestId: string | undefined;
};
const unknown = () => new Error('EDITOR_CHECKPOINT_OUTCOME_UNKNOWN');

/** Reconcile only an exact write from this editor; never adopt another editor's revision. */
export function createEditorCheckpointWriter() {
  const state: WriterState = { uncertain: undefined, acknowledged: undefined, createRequestId: undefined };
  let active: Promise<EditorCheckpoint> | undefined;
  const write = async (input: EditorCheckpointWrite): Promise<EditorCheckpoint> => {
    const captured = structuredClone(input);
    const pending = active
      ? active.catch(() => undefined).then(() => persist(state, captured))
      : persist(state, captured);
    active = pending;
    const settled = () => {
      if (active === pending) active = undefined;
    };
    void pending.then(settled, settled);
    return pending;
  };
  return Object.assign(write, { unresolved: () => state.uncertain !== undefined });
}

async function persist(state: WriterState, input: EditorCheckpointWrite): Promise<EditorCheckpoint> {
  if (state.uncertain) {
    const confirmed = await reconcile(state.uncertain);
    state.acknowledged = confirmed;
    state.uncertain = undefined;
    if (matchesInput(confirmed, input)) return confirmed;
    input = { ...input, previous: confirmed };
  }
  const acknowledged = state.acknowledged;
  if (acknowledged && !input.previous && matchesInput(acknowledged, input)) return acknowledged;
  input = withLatestCheckpoint(input, acknowledged);
  const attempt: Write = {
    ...input,
    createRequestId: input.previous ? undefined : (state.createRequestId ??= crypto.randomUUID())
  };
  try {
    state.acknowledged = await saveEditorCheckpoint(attempt);
    return state.acknowledged;
  } catch (failure) {
    if (rejected(failure)) throw createFailure(failure);
    state.uncertain = attempt;
    if (!attempt.previous) throw createFailure(failure);
    const confirmed = await reconcile(attempt);
    state.acknowledged = confirmed;
    state.uncertain = undefined;
    return confirmed;
  }
}

function withLatestCheckpoint(input: EditorCheckpointWrite, acknowledged: EditorCheckpoint | undefined) {
  if (!acknowledged) return input;
  if (!input.previous || (input.previous.id === acknowledged.id && input.previous.revision < acknowledged.revision))
    return { ...input, previous: acknowledged };
  return input;
}

function rejected(failure: unknown) {
  return (
    failure instanceof Error &&
    [
      'INVALID_EDITOR_CHECKPOINT',
      'EDITOR_CHECKPOINT_CONFLICT',
      'EDITOR_CHECKPOINT_NOT_FOUND',
      'INVALID_EDITOR_CHECKPOINT_CREATE_REQUEST_ID',
      'INSPECTION_ADMIN_REQUIRED'
    ].includes(failure.message)
  );
}

async function reconcile(attempt: Write) {
  const previous = attempt.previous;
  if (!previous) {
    try {
      const saved = await saveEditorCheckpoint(attempt);
      if (saved.revision !== 1 || !matchesInput(saved, attempt)) throw new Error('EDITOR_CHECKPOINT_CONFLICT');
      return saved;
    } catch (failure) {
      throw createFailure(failure);
    }
  }
  let latest: EditorCheckpoint;
  try {
    latest = await loadEditorCheckpoint(previous.id);
  } catch {
    throw unknown();
  }
  if (latest.id !== previous.id) throw new Error('EDITOR_CHECKPOINT_CONFLICT');
  if (latest.revision === previous.revision + 1 && matchesInput(latest, attempt)) return latest;
  if (latest.revision === previous.revision && latest.editorSessionId === previous.editorSessionId) throw unknown();
  throw new Error('EDITOR_CHECKPOINT_CONFLICT');
}

function createFailure(failure: unknown) {
  const code = failure instanceof Error ? failure.message : '';
  const mapped: Record<string, string> = {
    INVALID_EDITOR_CHECKPOINT_CREATE_REQUEST_ID: 'INVALID_EDITOR_CHECKPOINT',
    EDITOR_CHECKPOINT_CREATE_REQUEST_CONFLICT: 'EDITOR_CHECKPOINT_CONFLICT',
    EDITOR_CHECKPOINT_CREATE_ADVANCED_CONFLICT: 'EDITOR_CHECKPOINT_CONFLICT',
    EDITOR_CHECKPOINT_CREATE_RETIRED: 'EDITOR_CHECKPOINT_NOT_FOUND'
  };
  return new Error(mapped[code] ?? (rejected(failure) ? code : 'EDITOR_CHECKPOINT_CREATE_UNCERTAIN'));
}

function matchesInput(value: EditorCheckpoint, input: Write) {
  return (
    value.editorSessionId === input.editorSessionId &&
    value.workflowId === (input.workflowId ?? null) &&
    value.baseDraftVersion === input.baseDraftVersion &&
    value.editorJson === JSON.stringify(input.content)
  );
}

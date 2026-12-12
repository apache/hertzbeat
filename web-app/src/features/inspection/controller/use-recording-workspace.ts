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
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { saveEditedSteps } from './recording-review-write';
import { recordingOperations } from './recording-document-actions';
import { useRecordingDocument } from './use-recording-document';
import type {
  RecordingCreatorHandoff,
  RecordingDraft,
  RecordingRecovery,
  RecordingWorkspaceView
} from '../model/recording-workspace';
import { hasConfirmedRecordingCapture, interruptedRecordingRecovery } from '../model/recording-workspace';
import { useRecordingBrowser } from './use-recording-browser';
import { useRecordingRecovery } from './use-recording-recovery';
import { workspaceView, recordingFailure } from './recording-workspace-state';
import { useRecordingRestartAttempt } from './use-recording-restart-attempt';
import { useRecordingSessionAttempt } from './use-recording-session-attempt';

export function useRecordingWorkspace(
  owner: string,
  initial: RecordingDraft,
  handoff?: RecordingCreatorHandoff
): RecordingWorkspaceView {
  const { draft, clientId, current, publish } = useRecordingDocument(owner, initial, handoff);
  const captureReview = useRecordingCaptureReview();
  const { writable, setWritable, mayWrite } = useWritableRecording();
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<RecordingRecovery>();
  const editingRef = useRef(editing);
  useLayoutEffect(() => {
    editingRef.current = editing;
  }, [editing]);
  const local = useRecordingRecovery(owner, draft.id, interruptedRecordingRecovery(draft));
  const { busy, active, run } = useRecordingOperation(setError, setWritable);
  const browser = useRecordingBrowser({
    owner,
    id: draft.id,
    clientId,
    draft,
    writable,
    mayWrite,
    capturePaused: () => active.current,
    remember: local.write,
    clear: local.clear,
    retained: () => local.current.current,
    fenced: () => setWritable(false),
    unresolved: () => Boolean(editingRef.current || local.current.current)
  });
  const document = {
    draft,
    clientId,
    current,
    publish,
    local,
    editing,
    setEditing,
    writable,
    mayWrite,
    owner,
    restartAttempt: useRecordingRestartAttempt(),
    sessionAttempt: useRecordingSessionAttempt(),
    captureReview,
    setWritable
  };
  const save = async () => {
    await saveEditedSteps(document);
  };
  const operations = recordingOperations({ ...document, save });
  const context = { ...document, save, busy, browser, error, active, setError, run, operations };
  const claim = useRecordingAttachment(context);
  return workspaceView({ ...context, claim });
}

function emptyDirectCapture(recording: RecordingDraft['content']['recording']) {
  return (
    recording.direct?.state === 'started' &&
    recording.phase === 'idle' &&
    !recording.authentication &&
    !recording.errorCode &&
    !recording.steps.length &&
    !recording.captureSteps.length
  );
}

function useRecordingAttachment(context: Omit<Parameters<typeof workspaceView>[0], 'claim'>) {
  const { draft, writable, busy, error, browser, run, current, local, editing, operations, captureReview } = context;
  const recording = draft.content.recording;
  const blocked = Boolean(editing || local.value || local.error);
  const attachable = writable && !blocked && recording.direct?.state === 'started';
  const claimedOnOpen = useRef(false);
  const pendingRun = useRef('');
  const claim = (observed?: RecordingDraft) =>
    run(async () => {
      await operations.claim(observed);
      if (!blocked && !local.current.current) pendingRun.current = current().content.recording.runId;
    });
  useEffect(() => {
    if (
      claimedOnOpen.current ||
      busy ||
      writable ||
      error ||
      blocked ||
      !recording.direct?.initialClaim ||
      !emptyDirectCapture(recording)
    )
      return;
    claimedOnOpen.current = true;
    void claim(draft);
  });
  useEffect(() => {
    if (busy || !pendingRun.current) return;
    if (!attachable || pendingRun.current !== recording.runId) {
      pendingRun.current = '';
      return;
    }
    if (browser.busy) return;
    const scope = recording.scope || (browser.scopes.length === 1 ? browser.scopes[0] : browser.scope);
    if (!scope || !browser.scopes.includes(scope)) return;
    if (scope !== browser.scope) {
      browser.select(scope);
      return;
    }
    pendingRun.current = '';
    void run(async () => {
      const taken = await browser.perform('take');
      const latest = current().content.recording;
      if (
        taken &&
        !taken.error &&
        !taken.recordingError &&
        !taken.authentication &&
        latest.runId === recording.runId &&
        emptyDirectCapture(latest) &&
        !local.current.current
      ) {
        captureReview.reset();
        await browser.perform('record');
      }
    });
  });
  return () => claim();
}

function useRecordingCaptureReview() {
  const [reviewed, setReviewed] = useState('');
  const signature = (draft: RecordingDraft) =>
    JSON.stringify([draft.content.recording.runId, draft.content.recording.captureSteps]);
  return {
    unresolved: (draft: RecordingDraft) => hasConfirmedRecordingCapture(draft) && reviewed !== signature(draft),
    acknowledge: (draft: RecordingDraft) => setReviewed(signature(draft)),
    reset: () => setReviewed('')
  };
}

function useWritableRecording() {
  const [writable, writeWritable] = useState(false);
  const writableRef = useRef(false);
  useLayoutEffect(
    () => () => {
      writableRef.current = false;
    },
    []
  );
  const setWritable = useCallback((value: boolean) => {
    writableRef.current = value;
    writeWritable(value);
  }, []);
  const mayWrite = useCallback(() => writableRef.current, []);
  return { writable, setWritable, mayWrite };
}

function useRecordingOperation(setError: (value: string) => void, setWritable: (value: boolean) => void) {
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  const run = async (operation: () => Promise<void>, errorOwner: 'workspace' | 'caller' = 'workspace') => {
    if (active.current) return;
    active.current = true;
    setBusy(true);
    if (errorOwner === 'workspace') setError('');
    try {
      await operation();
    } catch (failure) {
      const conflict = failure instanceof Error && failure.message === 'RECORDING_DOCUMENT_CONFLICT';
      if (errorOwner === 'caller' && !conflict) throw new Error(recordingFailure(failure), { cause: failure });
      setError(recordingFailure(failure));
      if (conflict) setWritable(false);
    } finally {
      active.current = false;
      setBusy(false);
    }
  };
  return { busy, active, run };
}

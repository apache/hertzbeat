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
import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { inspectionQueryKeys as keys } from '../model/inspection-query-keys';
import type { RecordingDraft } from '../model/recording-workspace';
import type { WorkspaceDesktop, WorkspaceFrame } from '../model/browser-workspace';
import type { PageStamp } from './browser-workspace-frame-recovery';
import type { browserWorkspaceCommand } from '../api/browser-workspace-api';
import { useBrowserWorkspace } from './use-browser-workspace';
import { useRecordingDesktopCapture } from './use-recording-desktop-capture';
import { useRecordingPage } from './use-recording-page-view';
import { useRecordingRestartedBrowser } from './use-recording-restarted-browser';
import {
  recordingBrowserCommand,
  loadRecordingBrowserScopes,
  recordingRecovery,
  type RecordingBrowserOptions as BrowserOptions
} from './recording-browser-commands';
type BrowserSnapshot = {
  frame: WorkspaceFrame | undefined;
  desktop: () => WorkspaceDesktop | undefined;
  checkpoint?: PageStamp | undefined;
};

function useRecordingTransport(options: BrowserOptions, snapshotRef: { current: BrowserSnapshot }) {
  const client = useQueryClient();
  const latest = useRef(options);
  useLayoutEffect(() => {
    latest.current = options;
  }, [options]);
  const { owner, id } = options;
  const generationRef = useRecordingGeneration(owner, id, options.draft.content.recording.runId);
  const draft = useCallback(
    () => client.getQueryData<RecordingDraft>(keys.recording(owner, id)) ?? latest.current.draft,
    [client, owner, id]
  );
  const interrupted = useRecordingInterruption(draft, latest);
  const scopeLost = useCallback(() => {
    // A scope read can finish after this document has lost the writer claim.
    if (latest.current.mayWrite?.() ?? latest.current.writable) interrupted();
  }, [interrupted]);
  const transport = useMemo(
    () => ({
      load: () => loadRecordingBrowserScopes(id, draft().content.recording.scope, scopeLost, generationRef),
      command: (...args: Parameters<typeof browserWorkspaceCommand>) =>
        recordingBrowserCommand(
          {
            owner,
            id,
            client,
            options: latest.current,
            draft: draft(),
            frame: snapshotRef.current.frame,
            checkpoint: () =>
              (latest.current.mayWrite?.() ?? latest.current.writable) ? snapshotRef.current.checkpoint : undefined,
            desktop: snapshotRef.current.desktop,
            generation: generationRef,
            interrupted
          },
          args
        )
    }),
    [owner, id, client, draft, generationRef, interrupted, scopeLost, snapshotRef]
  );
  return { latest, draft, generationRef, transport };
}

export function useRecordingBrowser(options: BrowserOptions) {
  const snapshotRef = useRef<BrowserSnapshot>({ frame: undefined, desktop: () => undefined });
  const { latest, draft, generationRef, transport } = useRecordingTransport(options, snapshotRef);
  const recording = options.draft.content.recording;
  const browser = useBrowserWorkspace(recording.runId, {
    ...transport,
    clientId: options.clientId,
    initialScope: recording.scope,
    deferTakeFrame: recording.direct?.state === 'started',
    releaseOnUnmount: false
  });
  const { checkpoint, ...page } = useRecordingPage(browser, options);
  const workbench = { ...browser, ...page };
  useLayoutEffect(() => {
    const observed = recording.phase === 'recording' ? checkpoint : undefined;
    snapshotRef.current = {
      frame: browser.frame,
      desktop: browser.currentDesktop,
      checkpoint: observed
    };
    if (
      observed &&
      browser.error === 'WORKSPACE_BUSY' &&
      !browser.inputBlocked &&
      captureAllowed(latest.current, draft())
    )
      browser.confirmPageFrame(observed);
  });
  useRecordingDesktopCapture(workbench, () => captureAllowed(latest.current, draft()));
  useRecordingRestartedBrowser(workbench, recording.runId, recording.scope, () => canAttachRestart(latest.current));
  return {
    ...workbench,
    select: (value: string) => {
      generationRef.current++;
      browser.select(value);
    }
  };
}
function canAttachRestart(options: BrowserOptions) {
  const state = options.draft.content.recording.direct?.state;
  return (!state || state === 'started') && (options.mayWrite?.() ?? options.writable) && !options.unresolved();
}
function useRecordingGeneration(owner: string, id: string, runId: string) {
  const generation = useRef(0);
  useLayoutEffect(
    () => () => {
      generation.current++;
    },
    [owner, id, runId]
  );
  return generation;
}
function useRecordingInterruption(draft: () => RecordingDraft, latestRef: { current: BrowserOptions }) {
  return useCallback(() => {
    const value = draft();
    const retained = latestRef.current.retained();
    if (value.content.recording.phase === 'recording')
      latestRef.current.remember({
        ...recordingRecovery(value, true),
        ...(retained?.pendingStep ? { pendingStep: retained.pendingStep } : {})
      });
  }, [draft, latestRef]);
}
function captureAllowed(options: BrowserOptions, draft: RecordingDraft) {
  return (
    draft.content.recording.phase === 'recording' &&
    (options.mayWrite?.() ?? options.writable) &&
    !options.capturePaused?.() &&
    !options.unresolved()
  );
}

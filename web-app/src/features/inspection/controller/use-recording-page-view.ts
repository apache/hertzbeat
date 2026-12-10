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
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { ApiMessageError } from '@/core/http/api-message';
import type { BrowserWorkspaceView, WorkspaceReply } from '../model/browser-workspace';
import { recordingTargetOrigin } from '../model/recording-workspace';
import { pageAllowsDomainApproval, type RecordingPageView } from '../model/recording-page-protocol';
import type { RecordingBrowserOptions } from './recording-browser-commands';
import { useRecordingPageConnection } from './use-recording-page-connection';
import type { RecordingPageSession } from './recording-page-session';

export function useRecordingPage(
  browser: BrowserWorkspaceView & { reportFailure: (error: ApiMessageError) => void },
  options: RecordingBrowserOptions
) {
  const { owner, id, clientId, draft } = options;
  const { scope, continuity } = browser;
  const origin = recordingTargetOrigin(draft);
  const target =
    draft.content.recording.phase === 'recording' &&
    (!browser.recordingBoundary || browser.recordingBoundary.origin === origin)
      ? origin
      : '';
  const eligible = heldDirectPage(browser, options);
  const problem = pageControlError(browser);
  const control =
    draft.content.recording.direct?.state === 'started'
      ? JSON.stringify([owner, id, clientId, draft.content.recording.runId, scope, continuity, origin])
      : '';
  const key = eligible && !problem ? control : '';
  const binding = useMemo(() => (key ? { id, clientId, scope } : undefined), [key, id, clientId, scope]);
  const permitted = () =>
    !document.hidden &&
    (options.mayWrite?.() ?? options.writable) &&
    !options.unresolved() &&
    !options.capturePaused?.() &&
    !browser.inputBlocked &&
    !pageControlError(browser);
  const { active, current, checkpoint, credentialSurface, credential } = useRecordingPageConnection(
    binding,
    target,
    permitted,
    error => {
      options.fenced();
      browser.reportFailure(error);
    }
  );
  const page: RecordingPageView | undefined = eligible
    ? {
        ...(problem
          ? { status: 'error' as const, error: problem }
          : (current?.state ?? { status: 'connecting' as const })),
        credentialSurface,
        send: (frame, inputs) => current?.session.send(frame, inputs),
        pick: (frame, point) => current?.session.pick(frame, point) ?? Promise.resolve(undefined),
        refresh: () => active.current?.view(true)
      }
    : undefined;
  const dispatch: BrowserWorkspaceView['perform'] = (...args) => {
    const session = active.current;
    return session && current?.state.status !== 'unsupported'
      ? session.control(args[0], () => browser.perform(...args))
      : browser.perform(...args);
  };
  return {
    page,
    credential,
    checkpoint,
    perform: useFirstPageCommands(control, browser, page, active, permitted, dispatch)
  };
}

function useFirstPageCommands(
  control: string,
  browser: BrowserWorkspaceView,
  page: RecordingPageView | undefined,
  active: { current: RecordingPageSession | undefined },
  permitted: () => boolean,
  dispatch: BrowserWorkspaceView['perform']
): BrowserWorkspaceView['perform'] {
  const first = useRef<{ control: string; requested: boolean }>();
  const fallback = useRef<RecordingPageSession>();
  const legacy = page?.status === 'unsupported';
  const ready = page?.status === 'live' || legacy;
  const attached = pageAllowsDomainApproval(page) || legacy;
  useLayoutEffect(() => {
    if (attached)
      return () => {
        first.current = undefined;
      };
  }, [control, attached]);
  useEffect(() => {
    if (!ready || !permitted() || browser.busy) return;
    const session = active.current;
    const needsFrame = legacy && fallback.current !== session && !browser.frame;
    if (legacy) fallback.current = session;
    if (first.current?.requested && first.current.control === control) {
      first.current = undefined;
      const recorded = dispatch('record');
      if (needsFrame)
        void recorded.then(reply => {
          if (active.current === session && confirmedPageControl(reply) && permitted()) void dispatch('frame');
        });
    } else if (needsFrame) {
      void dispatch('frame');
    }
  });
  return async (...args) => {
    const [action] = args;
    // An initial redirect can refuse Record before it takes effect. Wait for an admitted view.
    if (action === 'record' && !ready && first.current?.control === control) {
      first.current.requested = true;
      return;
    }
    if (action !== 'frame') first.current = undefined;
    const reply = await dispatch(...args);
    if (action === 'take' && control && confirmedPageControl(reply)) first.current = { control, requested: false };
    return reply;
  };
}

function confirmedPageControl(reply: WorkspaceReply | undefined) {
  return reply && !reply.error && !reply.recordingError && !reply.desktop && !reply.authentication;
}

function heldDirectPage(browser: BrowserWorkspaceView, options: RecordingBrowserOptions) {
  const recording = options.draft.content.recording;
  return (
    options.writable &&
    browser.held &&
    !!browser.scope &&
    browser.scope === recording.scope &&
    browser.scopes.includes(browser.scope) &&
    recording.direct?.state === 'started' &&
    !browser.desktop &&
    !browser.authentication
  );
}

function pageControlError(browser: BrowserWorkspaceView) {
  if (browser.expiresAt && Date.now() >= browser.expiresAt) return 'WORKSPACE_OWNER_REQUIRED';
  // Expiry of a legacy semantic snapshot is independent of the current leased page frame.
  return ['WORKSPACE_STALE_FRAME', 'WORKSPACE_BUSY'].includes(browser.error) ? '' : browser.error;
}

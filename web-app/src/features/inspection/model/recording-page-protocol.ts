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
export type RecordingPageFrame = {
  id: string;
  leaseId: string;
  interactive: true;
  credentialFillSupported?: boolean | undefined;
  sequence: number;
  width: number;
  height: number;
  image: string;
};
export type RecordingPageSelection = {
  token: string;
  label: string;
  options: { label: string; value: string; disabled: boolean }[];
};
export const recordingPageKeys = [
  'Tab',
  'Shift+Tab',
  'Enter',
  'Backspace',
  'Delete',
  'Escape',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
  'ControlOrMeta+A'
] as const;
type RecordingPageKey = (typeof recordingPageKeys)[number];
export type RecordingPageInput =
  | { type: 'pointerDown' | 'pointerUp'; x: number; y: number }
  | { type: 'wheel'; x: number; y: number; deltaY: number }
  | { type: 'text'; text: string }
  | { type: 'key'; key: RecordingPageKey }
  | { type: 'select'; token: string; value: string };
export type RecordingPageInteraction = RecordingPageInput | { type: 'pickAssertion'; x: number; y: number };
export type RecordingPageRequest =
  | { action: 'view' }
  | {
      action: 'interact';
      frameId: string;
      interaction: RecordingPageInteraction & { leaseId: string; sequence: number };
    };
export type RecordingAssertionTarget = { selector?: string | undefined; text?: string | undefined };
export type RecordingPagePick = (
  frame: RecordingPageFrame,
  point: { x: number; y: number }
) => Promise<RecordingAssertionTarget | undefined>;
export type RecordingPageReply = {
  assertionTarget?: RecordingAssertionTarget | null | undefined;
  frame?: RecordingPageFrame | null | undefined;
  selection?: RecordingPageSelection | null | undefined;
  inputSequence?: number | null | undefined;
  error?: string | null | undefined;
};
export type RecordingPageCommand = (request: RecordingPageRequest, signal: AbortSignal) => Promise<RecordingPageReply>;
export type RecordingPageSend = (frame: RecordingPageFrame, inputs: readonly RecordingPageInput[]) => void;
export type RecordingPageState =
  | { status: 'connecting' | 'unsupported' }
  | { status: 'error'; error: string }
  | { status: 'live'; frame: RecordingPageFrame; selection?: RecordingPageSelection | null | undefined };
export type RecordingPageView = RecordingPageState & {
  credentialSurface?: Pick<RecordingPageFrame, 'id' | 'leaseId'> | undefined;
  send: RecordingPageSend;
  pick?: RecordingPagePick;
  refresh: () => void;
};

/** Keep only the form identity through a recoverable view gap. Writes require a current capable frame. */
export function credentialFormSurface(state: RecordingPageState, previous: RecordingPageView['credentialSurface']) {
  if (state.status === 'live') {
    const { id, leaseId, credentialFillSupported } = state.frame;
    if (credentialFillSupported || previous?.leaseId === leaseId) return { id, leaseId };
  } else if (pageAllowsDomainApproval(state) || (state.status === 'error' && state.error === 'DISCONNECTED')) {
    return previous;
  }
}

/** A held writer can resolve the current origin while the runtime withholds its pixels. */
export function pageAllowsDomainApproval(page: RecordingPageState | undefined) {
  return (
    page?.status === 'connecting' ||
    page?.status === 'live' ||
    (page?.status === 'error' &&
      ['WORKSPACE_FRAME_UNAVAILABLE', 'WORKSPACE_BUSY', 'WORKSPACE_STALE_FRAME'].includes(page.error))
  );
}

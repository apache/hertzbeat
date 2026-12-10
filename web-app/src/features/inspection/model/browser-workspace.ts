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
import type { RecordingAuthenticationAction } from './recording-authentication';

export type WorkspaceFrame = {
  id: string;
  image: string;
  width: number;
  height: number;
  buttons: { target: string; x: number; y: number; width: number; height: number }[];
  inputs?: { target: string; label: string }[] | undefined;
};
export type WorkspaceAuthentication = {
  state: 'pending' | 'input' | 'check' | 'resumed';
  fields: { id: string; kind: 'account' | 'password' | 'code' }[];
  canSubmit?: boolean | undefined;
};
export type WorkspaceDesktop = {
  provider: 'neko';
  sessionId: string;
  serverUrl: string;
  width: number;
  height: number;
};
type RecordingBoundary = { state: 'pending' | 'active'; origin: string; documentId: string; afterStep: number };
export type CaptureOriginInput = { origin: string; documentId: string };
export type WorkspaceReply = {
  recordingBoundary?: RecordingBoundary | undefined;
  desktop?: WorkspaceDesktop | null | undefined;
  authentication?: WorkspaceAuthentication | null | undefined;
  steps?: unknown[] | null | undefined;
  error?: string | null | undefined;
  recordingError?: string | undefined;
  recordingAuthentication?:
    | { afterStep: number; state: 'pending' | 'complete'; actions?: RecordingAuthenticationAction[] | undefined }
    | undefined;
  frame?: WorkspaceFrame | null | undefined;
  leaseExpiresAt?: number | null | undefined;
};
export type WorkspaceAction =
  | 'take'
  | 'release'
  | 'frame'
  | 'tap'
  | 'input'
  | 'record'
  | 'stop'
  | 'authInput'
  | 'authSubmit'
  | 'resume'
  | 'captureOrigin';
export type BrowserWorkspaceView = {
  recordingLoginState?: 'pending' | 'complete' | undefined;
  recordingBoundary?: RecordingBoundary | undefined;
  desktop?: WorkspaceDesktop | undefined;
  attachDesktop?: (disconnect: () => void) => () => void;
  requestPending?: boolean;
  scopeLocked?: boolean;
  scopes: string[];
  scope: string;
  select: (value: string) => void;
  authentication?: WorkspaceAuthentication | undefined;
  frame?: WorkspaceFrame | undefined;
  expiresAt?: number | undefined;
  held: boolean;
  busy: boolean;
  inputBlocked?: boolean;
  recordingFailureLive?: boolean;
  continuity: number;
  error: string;
  perform: (
    action: WorkspaceAction,
    target?: string,
    value?: string,
    capture?: CaptureOriginInput
  ) => Promise<WorkspaceReply | undefined>;
};

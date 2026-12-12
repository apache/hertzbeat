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
import { expect, it } from 'vitest';
import { ApiMessageError } from '@/core/http/api-message';
import {
  parseRecordedSteps,
  parseWorkspaceReply,
  workspaceRecordingContinues,
  workspaceRecordingFailure,
  workspaceRecordingInterrupted
} from './browser-workspace-api';
it('rejects the entire recording for unsupported actions, extra data or invalid targets', () => {
  for (const invalid of [
    [],
    [{ type: 'tap', target: '' }],
    [{ type: 'tap', target: '   ' }],
    [{ type: 'tap', target: 'line\nbreak' }],
    [{ type: 'tap', target: 'x'.repeat(201) }],
    [{ type: 'fill', target: 'Password' }],
    [{ type: 'tap', target: 'Next', value: 'private fixture' }],
    Array.from({ length: 12 }, () => ({ type: 'tap', target: 'Next' }))
  ])
    expect(() => parseRecordedSteps(invalid)).toThrow();
  expect(parseRecordedSteps([{ type: 'tap', target: ' Next ' }])).toEqual([{ type: 'tap', target: ' Next ' }]);
});

it('classifies recording continuity from structured status and diagnostics, never message text', () => {
  for (const status of [undefined, 503, 401]) {
    const error = new ApiMessageError('WORKSPACE_BUSY', {
      ...(status === undefined ? {} : { status }),
      data: { error: 'WORKSPACE_BUSY' }
    });
    expect(workspaceRecordingInterrupted(error)).toBe(true);
  }
  expect(workspaceRecordingInterrupted(new ApiMessageError('WORKSPACE_BUSY', { status: 409 }))).toBe(true);
  expect(
    workspaceRecordingInterrupted(
      new ApiMessageError('arbitrary server text', {
        status: 409,
        data: { error: 'WORKSPACE_RECORDING_LIMIT' }
      })
    )
  ).toBe(false);
});

it('validates a document-bound capture permission separately from authentication', () => {
  const recordingBoundary = { state: 'pending', origin: 'https://example.net', documentId: 'doc-1', afterStep: 2 };
  expect(parseWorkspaceReply({ recordingBoundary })).toEqual({ recordingBoundary });
  expect(() =>
    parseWorkspaceReply({ recordingBoundary: { ...recordingBoundary, origin: 'https://example.net/?secret=1' } })
  ).toThrow();
  expect(() => parseWorkspaceReply({ recordingBoundary: { ...recordingBoundary, afterStep: -1 } })).toThrow();
});

it('retains value-free authentication activity in live polling responses', () => {
  const recordingAuthentication = { afterStep: 0, state: 'pending', actions: ['username', 'password'] };
  expect(parseWorkspaceReply({ recordingAuthentication })).toEqual({ recordingAuthentication });
});

it('accepts the exact page-load diagnostic and continues manual control only on the confirmed desktop', () => {
  const desktop = {
    provider: 'neko' as const,
    sessionId: 'held-session',
    serverUrl: '/api/inspection-workflows/runs/run/browser-workspaces/root/desktop/client',
    width: 1280,
    height: 720
  };
  const reply = { desktop, steps: [], recordingError: 'PAGE_LOAD_FAILED' };
  expect(parseWorkspaceReply(reply)).toEqual(reply);
  expect(workspaceRecordingContinues(reply, desktop)).toBe(true);
  for (const other of [
    { ...reply, desktop: null },
    { ...reply, desktop: { ...desktop, sessionId: 'different-session' } },
    { ...reply, authentication: { state: 'pending' as const, fields: [] } },
    { ...reply, error: 'WORKSPACE_OWNER_CONFLICT' },
    { ...reply, steps: [{ type: 'tap', target: 'Earlier action' }] },
    { ...reply, recordingError: 'WORKSPACE_BUSY' }
  ]) {
    expect(workspaceRecordingContinues(other, desktop)).toBe(false);
  }
  for (const recordingError of ['PAGE_LOAD_FAILED_DETAIL', 'Page failed to load', { code: 'PAGE_LOAD_FAILED' }]) {
    expect(() => parseWorkspaceReply({ ...reply, recordingError })).toThrow();
  }
});

it('returns only the bounded workspace rejection from a structured conflict', () => {
  const reply = { error: 'PAGE_LOAD_FAILED', steps: [] };
  expect(parseWorkspaceReply(reply)).toEqual(reply);
  const conflict = (data: unknown, status = 409) => new ApiMessageError('Command rejected', { status, data });
  expect(workspaceRecordingFailure(conflict({ ...reply, detail: 'discarded' }))).toEqual(reply);
  expect(workspaceRecordingFailure(conflict({ recordingError: reply.error, steps: [] }))).toEqual(reply);
  expect(workspaceRecordingFailure(conflict({ error: 'PAGE_LOAD_FAILED_DETAIL' }))).toBeUndefined();
  expect(workspaceRecordingFailure(conflict(reply, 403))).toBeUndefined();
});

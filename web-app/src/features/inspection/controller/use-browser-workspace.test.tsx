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
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ApiMessageError } from '@/core/http/api-message';
import { useBrowserWorkspace } from './use-browser-workspace';
import { bindPageCheckpoint } from './browser-workspace-frame-recovery';
const api = vi.hoisted(() => ({ list: vi.fn(), command: vi.fn() }));
vi.mock('../api/browser-workspace-api', async importOriginal => ({
  ...(await importOriginal<typeof import('../api/browser-workspace-api')>()),
  loadBrowserWorkspaces: api.list,
  browserWorkspaceCommand: api.command
}));
const frame = {
  id: 'frame',
  image: 'eA==',
  width: 100,
  height: 100,
  buttons: [{ target: 'Increment', x: 1, y: 1, width: 20, height: 10 }]
};
beforeEach(() => {
  api.list.mockResolvedValue(['scope']);
  api.command.mockResolvedValue({ frame, error: null, leaseExpiresAt: Date.now() + 100000 });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});
async function mount() {
  const hook = renderHook(() => useBrowserWorkspace('run'));
  await waitFor(() => expect(hook.result.current.scopes).toEqual(['scope']));
  act(() => hook.result.current.select('scope'));
  return hook;
}
it('keeps a dedicated recording lease on unmount and uses its own transport and fresh document identity', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const command = vi.fn().mockResolvedValue({ frame, error: null });
  const list = vi.fn().mockResolvedValueOnce(['other']).mockResolvedValue(['scope']);
  const clientId = crypto.randomUUID();
  const { result, unmount } = renderHook(() =>
    useBrowserWorkspace('run', {
      clientId,
      initialScope: 'scope',
      releaseOnUnmount: false,
      load: list,
      command
    })
  );
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(result.current.scopes).toEqual(['other']);
  expect(result.current.scope).toBe('scope');
  expect(command).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(result.current.scopes).toEqual(['scope']);
  await act(async () => {
    await result.current.perform('take');
  });
  expect(command).toHaveBeenCalledWith('run', 'scope', clientId, 'take', undefined, undefined, undefined);
  expect(command.mock.calls.filter(call => call[3] === 'frame')).toHaveLength(0);
  unmount();
  await Promise.resolve();
  expect(command.mock.calls.some(call => call[3] === 'release')).toBe(false);
});
it('discards a late scope listing after a newer poll confirms an available trial workspace', async () => {
  vi.useFakeTimers();
  let finish!: (scopes: string[]) => void;
  api.list
    .mockReturnValueOnce(
      new Promise<string[]>(resolve => {
        finish = resolve;
      })
    )
    .mockResolvedValue(['current']);
  const { result } = renderHook(() => useBrowserWorkspace('run'));
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(result.current.approvalScope).toBe('current');
  await act(async () => {
    finish(['expired']);
    await Promise.resolve();
  });
  expect(result.current.scopes).toEqual(['current']);
  expect(result.current.approvalScope).toBe('current');
  expect(result.current.scope).toBe('');
  expect(api.command).not.toHaveBeenCalled();
});
it('keeps a confirmed recording takeover when a scope poll started before it returns late', async () => {
  vi.useFakeTimers();
  let finishPoll!: (scopes: string[]) => void;
  let finishTake!: (reply: { desktop: typeof desktop }) => void;
  const oldList = new Promise<string[]>(resolve => {
    finishPoll = resolve;
  });
  const load = vi.fn().mockResolvedValueOnce(['scope']).mockReturnValueOnce(oldList).mockResolvedValue([]);
  const command = vi.fn(
    () =>
      new Promise<{ desktop: typeof desktop }>(resolve => {
        finishTake = resolve;
      })
  );
  const { result } = renderHook(() => useBrowserWorkspace('run', { initialScope: 'scope', load, command }));
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(result.current.scopes).toEqual(['scope']);
  expect(load).toHaveBeenCalledTimes(2);
  let taken!: ReturnType<typeof result.current.perform>;
  act(() => {
    taken = result.current.perform('take');
  });
  await act(async () => {
    finishPoll([]);
    await oldList;
  });
  await act(async () => {
    finishTake({ desktop });
    await taken;
  });
  expect(await taken).toEqual({ desktop });
  expect(result.current.held).toBe(true);
  expect(result.current.desktop).toEqual(desktop);
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(result.current.held).toBe(false);
  expect(result.current.error).toBe('WORKSPACE_CLOSED');
  expect(result.current.desktop).toBeUndefined();
});
it('waits for a confirmed first listing and stops implicit observation when that scope can no longer be verified', async () => {
  vi.useFakeTimers();
  const offline = new Error('offline');
  api.list
    .mockRejectedValueOnce(offline)
    .mockResolvedValueOnce(['scope'])
    .mockRejectedValueOnce(offline)
    .mockResolvedValue(['scope']);
  const { result } = renderHook(() => useBrowserWorkspace('run'));
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(result.current.approvalScope).toBe('');
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(result.current.approvalScope).toBe('scope');
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(result.current.approvalScope).toBe('');
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(result.current.scopes).toEqual(['scope']);
  expect(result.current.approvalScope).toBe('');
  expect(api.command).not.toHaveBeenCalled();
});
it('uses frame-bound taps, rejects repeated UI clicks and releases on close', async () => {
  const { result, unmount } = await mount();
  await act(async () => {
    await result.current.perform('take');
  });
  expect(result.current.frame).toEqual(frame);
  await act(async () => {
    const pending = result.current.perform('tap', 'Increment');
    void result.current.perform('tap', 'Increment');
    await pending;
  });
  expect(api.command.mock.calls.filter(call => call[3] === 'tap')).toHaveLength(1);
  expect(api.command).toHaveBeenCalledWith('run', 'scope', expect.any(String), 'tap', 'Increment', 'frame', undefined);
  unmount();
  await waitFor(() => expect(api.command.mock.calls.at(-1)?.[3]).toBe('release'));
});
it('clears the previous frame on sensitive, permission and disconnection responses', async () => {
  const { result } = await mount();
  await act(async () => {
    await result.current.perform('take');
  });
  for (const code of ['WORKSPACE_SENSITIVE', 'INSPECTION_ADMIN_REQUIRED', 'DISCONNECTED']) {
    api.command.mockRejectedValueOnce(new ApiMessageError(code, { status: 409 }));
    await act(async () => {
      await result.current.perform('frame');
    });
    expect(result.current.frame).toBeUndefined();
    expect(result.current.error).toBe(code);
  }
});
it('does not claim ownership after a rejected takeover', async () => {
  const { result } = await mount();
  api.command.mockRejectedValueOnce(new ApiMessageError('WORKSPACE_OWNER_CONFLICT', { status: 409 }));
  await act(async () => {
    await result.current.perform('take');
  });
  expect(result.current.held).toBe(false);
  expect(result.current.frame).toBeUndefined();
});
it('retains release after successful takeover when the first frame is sensitive', async () => {
  const { result } = await mount();
  api.command
    .mockResolvedValueOnce({ error: null })
    .mockRejectedValueOnce(new ApiMessageError('WORKSPACE_SENSITIVE', { status: 409 }));
  await act(async () => {
    await result.current.perform('take');
  });
  expect(result.current.held).toBe(true);
  expect(result.current.frame).toBeUndefined();
  await act(async () => {
    await result.current.perform('release');
  });
  expect(result.current.held).toBe(false);
});

it.each(['closed', 'disconnected'])('ignores a late frame after the workspace is %s', async failure => {
  vi.useFakeTimers();
  const { result } = renderHook(() => useBrowserWorkspace('run'));
  await act(() => vi.advanceTimersByTimeAsync(0));
  act(() => result.current.select('scope'));
  await act(async () => {
    await result.current.perform('take');
  });
  let reply!: (value: { frame: typeof frame }) => void;
  api.command.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        reply = resolve;
      })
  );
  let pending: ReturnType<typeof result.current.perform>;
  act(() => {
    pending = result.current.perform('frame');
  });
  if (failure === 'closed') api.list.mockResolvedValueOnce([]);
  else api.list.mockRejectedValueOnce(new Error('offline'));
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(result.current.frame).toBeUndefined();
  expect(result.current.error).toBe(failure === 'closed' ? 'WORKSPACE_CLOSED' : 'DISCONNECTED');
  await act(async () => {
    reply({ frame });
    await pending;
  });
  expect(result.current.frame).toBeUndefined();
  expect(result.current.error).toBe(failure === 'closed' ? 'WORKSPACE_CLOSED' : 'DISCONNECTED');
  if (failure === 'closed') expect(result.current.held).toBe(false);
});

it('keeps the page image after an explicit unsupported recording rejection without keeping click targets', async () => {
  const { result } = await mount();
  await act(async () => {
    await result.current.perform('take');
  });
  api.command.mockRejectedValueOnce(
    new ApiMessageError('Operation unavailable', { status: 409, data: { steps: [], error: 'WORKSPACE_SENSITIVE' } })
  );
  await act(async () => {
    await result.current.perform('record');
  });
  expect(result.current.frame?.image).toBe(frame.image);
  expect(result.current.frame?.buttons).toEqual([]);
  expect(result.current.frame?.inputs).toEqual([]);
  expect(result.current.error).toBe('WORKSPACE_SENSITIVE');
  expect(result.current.held).toBe(true);
});

it('keeps a rejected stop visible through background frames until the next user command', async () => {
  const { result } = await mount();
  await act(async () => {
    await result.current.perform('take');
  });
  api.command.mockRejectedValueOnce(new ApiMessageError('WORKSPACE_BUSY', { status: 409 }));
  await act(async () => {
    await result.current.perform('stop');
  });
  expect(result.current.error).toBe('WORKSPACE_BUSY');
  await act(async () => {
    await result.current.perform('frame');
  });
  expect(result.current.error).toBe('WORKSPACE_BUSY');
  await act(async () => {
    await result.current.perform('stop');
  });
  expect(result.current.error).toBe('');
});

it('keeps capture consent document-bound and clears it when control or scope changes', async () => {
  const boundary = { state: 'pending', origin: 'https://example.net', documentId: 'doc-1', afterStep: 1 };
  api.command.mockResolvedValue({ frame, recordingBoundary: boundary });
  const { result } = await mount();
  await act(async () => {
    await result.current.perform('take');
  });
  expect(result.current.recordingBoundary).toEqual(boundary);
  const capture = { origin: boundary.origin, documentId: boundary.documentId };
  await act(async () => {
    await result.current.perform('captureOrigin', undefined, undefined, capture);
  });
  expect(api.command).toHaveBeenCalledWith(
    'run',
    'scope',
    expect.any(String),
    'captureOrigin',
    undefined,
    undefined,
    undefined,
    capture
  );
  await act(async () => {
    await result.current.perform('release');
  });
  expect(result.current.recordingBoundary).toBeUndefined();
  act(() => result.current.select('other'));
  expect(result.current.recordingBoundary).toBeUndefined();
});

it('refreshes a stale capture request without losing control or retrying authorization', async () => {
  const { result } = await mount();
  await act(async () => {
    await result.current.perform('take');
  });
  const fresh = { state: 'pending', origin: 'https://example.net', documentId: 'doc-2', afterStep: 1 };
  api.command
    .mockRejectedValueOnce(new ApiMessageError('WORKSPACE_COMMAND_REJECTED', { status: 409 }))
    .mockResolvedValueOnce({ frame, recordingBoundary: fresh });
  await act(async () => {
    await result.current.perform('captureOrigin', undefined, undefined, { origin: fresh.origin, documentId: 'doc-1' });
  });
  expect(result.current.held).toBe(true);
  expect(result.current.recordingBoundary).toEqual(fresh);
  expect(api.command.mock.calls.filter(call => call[3] === 'captureOrigin')).toHaveLength(1);
  expect(api.command.mock.calls.at(-1)?.[3]).toBe('frame');
});

const desktop = {
  provider: 'neko' as const,
  sessionId: 'desktop-1',
  serverUrl: 'https://desktop.example',
  width: 100,
  height: 100
};
async function mountDesktop() {
  api.command.mockResolvedValue({ desktop });
  const hook = await mount();
  await act(async () => {
    await hook.result.current.perform('take');
  });
  return hook;
}
it('keeps the poll warning on a repeated page sequence or a replacement connection with the same lease', async () => {
  const { result } = await mount();
  await act(async () => {
    await result.current.perform('take');
  });
  const leaseExpiresAt = Date.now() + 60000;
  const observed = { connection: Symbol(), leaseId: 'held', sequence: 9, live: false };
  api.command.mockResolvedValueOnce(
    bindPageCheckpoint({ frame: null, steps: [], recordingError: 'WORKSPACE_BUSY', leaseExpiresAt }, observed)
  );
  await act(async () => {
    await result.current.perform('frame');
  });
  const replacement = { ...observed, live: true, sequence: 10, connection: Symbol() };
  act(() => result.current.confirmPageFrame({ ...observed, sequence: 10 }));
  act(() => result.current.confirmPageFrame({ ...observed, live: true }));
  act(() => result.current.confirmPageFrame(replacement));
  api.command.mockResolvedValueOnce(bindPageCheckpoint({ frame, steps: [], leaseExpiresAt }, replacement));
  await act(async () => {
    await result.current.perform('frame');
  });
  expect(result.current.held).toBe(true);
  expect(result.current.error).toBe('WORKSPACE_BUSY');
});

it('clears a frame-only busy rejection after confirmed recovery on the same desktop', async () => {
  const { result } = await mountDesktop();
  api.command.mockRejectedValueOnce(new ApiMessageError('WORKSPACE_BUSY', { status: 409 }));
  await act(async () => {
    await result.current.perform('frame');
  });
  expect(result.current.error).toBe('WORKSPACE_BUSY');
  expect(result.current.held).toBe(true);
  expect(result.current.busy).toBe(false);
  expect(result.current.desktop).toEqual(desktop);
  await act(async () => {
    await result.current.perform('frame');
  });
  expect(result.current.error).toBe('');
});
it.each(['stop', 'record', 'captureOrigin'] as const)(
  'preserves rejected explicit %s through healthy desktop frames',
  async action => {
    const { result } = await mountDesktop();
    api.command.mockRejectedValueOnce(new ApiMessageError('WORKSPACE_BUSY', { status: 409 }));
    await act(async () => {
      await result.current.perform(action);
    });
    await act(async () => {
      await result.current.perform('frame');
    });
    expect(result.current.error).toBe('WORKSPACE_BUSY');
  }
);
it.each([
  { desktop, error: 'WORKSPACE_BUSY' },
  { desktop: { ...desktop, sessionId: 'other' } },
  {},
  { desktop, authentication: { state: 'pending', fields: [] } }
])('does not infer recovery from an unconfirmed desktop frame %#', async reply => {
  const { result } = await mountDesktop();
  api.command.mockRejectedValueOnce(new ApiMessageError('WORKSPACE_BUSY', { status: 409 }));
  await act(async () => {
    await result.current.perform('frame');
  });
  api.command.mockResolvedValueOnce(reply);
  await act(async () => {
    await result.current.perform('frame');
  });
  expect(result.current.error).toBe('WORKSPACE_BUSY');
});
it.each([
  ['WORKSPACE_STALE_FRAME', 409],
  ['WORKSPACE_OWNER_CONFLICT', 409],
  ['DISCONNECTED', 503],
  ['WORKSPACE_BUSY', 503]
] as const)('preserves nonrecoverable frame error %s (%s)', async (code, status) => {
  const { result } = await mountDesktop();
  api.command.mockRejectedValueOnce(new ApiMessageError(code, { status }));
  await act(async () => {
    await result.current.perform('frame');
  });
  await act(async () => {
    await result.current.perform('frame');
  });
  expect(result.current.error).toBe(code);
});
it('does not let a late healthy frame clear a newer ownership failure', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const { result } = await mountDesktop();
  api.command.mockRejectedValueOnce(new ApiMessageError('WORKSPACE_BUSY', { status: 409 }));
  await act(async () => {
    await result.current.perform('frame');
  });
  let reply!: (value: { desktop: typeof desktop }) => void;
  api.command.mockReturnValueOnce(
    new Promise(resolve => {
      reply = resolve;
    })
  );
  let pending!: ReturnType<typeof result.current.perform>;
  act(() => {
    pending = result.current.perform('frame');
  });
  api.list.mockResolvedValueOnce([]);
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(result.current.error).toBe('WORKSPACE_CLOSED');
  await act(async () => {
    reply({ desktop });
    await pending;
  });
  expect(result.current.error).toBe('WORKSPACE_CLOSED');
  expect(result.current.held).toBe(false);
});

it('does not downgrade a rejected stop to a recoverable poll failure', async () => {
  const { result } = await mountDesktop();
  api.command.mockRejectedValueOnce(new ApiMessageError('WORKSPACE_BUSY', { status: 409 }));
  await act(async () => {
    await result.current.perform('stop');
  });
  api.command.mockRejectedValueOnce(new ApiMessageError('WORKSPACE_BUSY', { status: 409 }));
  await act(async () => {
    await result.current.perform('frame');
  });
  await act(async () => {
    await result.current.perform('frame');
  });
  expect(result.current.error).toBe('WORKSPACE_BUSY');
});

const heldDesktop = {
  ...desktop,
  serverUrl: '/api/inspection-workflows/runs/run/browser-workspaces/scope/desktop/client'
};
it.each([
  { name: 'busy workspace', frame: { error: 'WORKSPACE_BUSY', steps: [] }, stopped: true },
  {
    name: 'changed desktop',
    frame: { recordingError: 'WORKSPACE_BUSY', steps: [], desktop: { ...heldDesktop, sessionId: 'other' } },
    stopped: false
  },
  { name: 'missing desktop', frame: { recordingError: 'WORKSPACE_BUSY', steps: [] }, stopped: false },
  { name: 'missing step list', frame: { recordingError: 'WORKSPACE_BUSY', desktop: heldDesktop }, stopped: false },
  {
    name: 'human authentication',
    frame: {
      recordingError: 'WORKSPACE_BUSY',
      steps: [],
      desktop: heldDesktop,
      authentication: { state: 'pending', fields: [] }
    },
    stopped: false
  },
  { name: 'ownership lost', frame: { error: 'WORKSPACE_OWNER_CONFLICT', steps: [] }, stopped: false }
])('honors the queued Stop fence after a $name reply', async ({ frame, stopped }) => {
  const { result } = await mount();
  api.command.mockResolvedValueOnce({ desktop: heldDesktop });
  await act(async () => {
    await result.current.perform('take');
  });
  let finishFrame!: () => void;
  api.command
    .mockClear()
    .mockImplementationOnce(
      () =>
        new Promise(resolve => {
          finishFrame = () => resolve(frame);
        })
    )
    .mockResolvedValue({ error: 'PAGE_LOAD_FAILED', steps: [] });
  await act(async () => {
    const poll = result.current.perform('frame');
    const stop = result.current.perform('stop');
    finishFrame();
    await Promise.all([poll, stop]);
  });
  expect(api.command.mock.calls.map(call => String(call[3]))).toEqual(stopped ? ['frame', 'stop'] : ['frame']);
  if (stopped) {
    expect(result.current.error).toBe('PAGE_LOAD_FAILED');
    expect(result.current.held).toBe(true);
    expect(result.current.desktop).toBeUndefined();
    expect(result.current.authentication).toBeUndefined();
  }
});

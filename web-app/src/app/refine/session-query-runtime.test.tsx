/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useSessionIdentityBoundary } from '@/core/auth/session-identity-context';
import {
  anonymousSession,
  getSession,
  sessionQueryKey,
  SessionRequestError,
  type UiSession
} from '@/core/auth/session-api';
import { apiFetch, refreshBrowserSessionResult } from '@/core/http/http-client';

const sessionApi = vi.hoisted(() => ({ refreshSession: vi.fn() }));
const convergence = vi.hoisted(() => ({
  broadcast: vi.fn(),
  close: vi.fn(),
  notify: undefined as (() => void) | undefined
}));
vi.mock('@/core/auth/session-api', async () => ({
  ...(await vi.importActual<typeof import('@/core/auth/session-api')>('@/core/auth/session-api')),
  refreshSession: sessionApi.refreshSession
}));
vi.mock('@/core/auth/session-convergence-channel', () => ({
  createSessionConvergenceChannel: (notify: () => void) => {
    convergence.notify = notify;
    return { broadcast: convergence.broadcast, close: convergence.close };
  }
}));

import { SessionQueryRuntime, type SessionQueryRuntimeValue } from './session-query-runtime';

const userA = authenticatedSession('operator-a', 'workspace-a');
const userB = authenticatedSession('operator-b', 'workspace-b');

describe('SessionQueryRuntime', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionApi.refreshSession.mockReset();
    convergence.notify = undefined;
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('rotates the mounted client so a late user A mutation cannot reach anonymous or user B', async () => {
    const clients: QueryClient[] = [];
    const createQueryClient = () => {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      clients.push(client);
      return client;
    };
    render(
      <SessionQueryRuntime createQueryClient={createQueryClient}>
        {runtime => (
          <QueryClientProvider key={runtime.generation} client={runtime.queryClient}>
            <RuntimeProbe runtime={runtime} />
          </QueryClientProvider>
        )}
      </SessionQueryRuntime>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Publish user A' }));
    const userAClient = clients.at(-1);
    if (!userAClient) throw new Error('User A QueryClient was not created.');

    let resolveMutation: () => void = () => undefined;
    const mutationResult = new Promise<void>(resolve => {
      resolveMutation = resolve;
    });
    const lateMutation = userAClient
      .getMutationCache()
      .build(userAClient, {
        mutationFn: () => mutationResult,
        onSuccess: () => userAClient.setQueryData(['protected', 'late-a'], 'operator-a')
      })
      .execute(undefined);

    fireEvent.click(screen.getByRole('button', { name: 'Publish anonymous' }));
    const anonymousClient = clients.at(-1);
    expect(anonymousClient).not.toBe(userAClient);
    expect(screen.getByTestId('client-match')).toHaveTextContent('same');
    expect(anonymousClient?.getQueryData(sessionQueryKey)).toEqual(anonymousSession);

    resolveMutation();
    await lateMutation;
    expect(userAClient.getQueryData(['protected', 'late-a'])).toBe('operator-a');
    expect(anonymousClient?.getQueryData(['protected', 'late-a'])).toBeUndefined();

    fireEvent.click(screen.getByRole('button', { name: 'Publish user B' }));
    const userBClient = clients.at(-1);
    expect(userBClient).not.toBe(anonymousClient);
    expect(screen.getByTestId('client-match')).toHaveTextContent('same');
    expect(userBClient?.getQueryData(sessionQueryKey)).toEqual(userB);
    expect(userBClient?.getQueryData(['protected', 'late-a'])).toBeUndefined();
  });

  it('broadcasts one identity-free event for a local rotation and never echoes an external signal', () => {
    const clients: QueryClient[] = [];
    renderRuntime(clients);

    fireEvent.click(screen.getByRole('button', { name: 'Publish user A' }));
    expect(convergence.broadcast).toHaveBeenCalledOnce();

    convergence.notify?.();
    expect(convergence.broadcast).toHaveBeenCalledOnce();
    expect(clients).toHaveLength(3);
    expect(clients.at(-1)?.getQueryData(sessionQueryKey)).toBeUndefined();
  });

  it('moves an external signal to an empty checking client before the authoritative session read', async () => {
    const clients: QueryClient[] = [];
    const sessionRead = deferred<Response>();
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockReturnValue(sessionRead.promise));
    renderRuntimeWithSessionProvider(clients);
    await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    sessionRead.resolve(sessionResponse(userA));
    await screen.findByText('operator-a');
    const userAClient = clients.at(-1);
    userAClient?.setQueryData(['protected', 'workspace-a'], 'operator-a');

    const userBRead = deferred<Response>();
    vi.mocked(fetch).mockReturnValueOnce(userBRead.promise);
    convergence.notify?.();

    const checkingClient = clients.at(-1);
    expect(checkingClient).not.toBe(userAClient);
    expect(checkingClient?.getQueryData(sessionQueryKey)).toBeUndefined();
    expect(checkingClient?.getQueryData(['protected', 'workspace-a'])).toBeUndefined();
    userBRead.resolve(sessionResponse(userB));

    await screen.findByText('operator-b');
    expect(checkingClient?.getQueryData(sessionQueryKey)).toEqual(userB);
    expect(checkingClient?.getQueryData(['protected', 'workspace-a'])).toBeUndefined();
  });

  it('keeps a failed external convergence read fail closed without restoring user A', async () => {
    const clients: QueryClient[] = [];
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(sessionResponse(userA))
      .mockRejectedValueOnce(new TypeError('offline'));
    vi.stubGlobal('fetch', fetchMock);
    renderRuntimeWithSessionProvider(clients);
    await screen.findByText('operator-a');

    convergence.notify?.();

    await screen.findByText('none');
    const failedClient = clients.at(-1);
    expect(failedClient?.getQueryData(sessionQueryKey)).toBeUndefined();
    expect(failedClient?.getQueryCache().find({ queryKey: sessionQueryKey })?.state.status).toBe('error');
    expect(screen.queryByText('operator-a')).not.toBeInTheDocument();
    expect(convergence.broadcast).not.toHaveBeenCalled();
  });

  it('contains late user A query and mutation completions in the retired client', async () => {
    const clients: QueryClient[] = [];
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(sessionResponse(userA));
    vi.stubGlobal('fetch', fetchMock);
    renderRuntimeWithSessionProvider(clients);
    await screen.findByText('operator-a');
    const userAClient = clients.at(-1);
    if (!userAClient) throw new Error('User A QueryClient was not created.');
    const lateQuery = deferred<string>();
    const lateMutation = deferred<void>();
    const queryPromise = userAClient.fetchQuery({
      queryKey: ['protected', 'late-query-a'],
      queryFn: () => lateQuery.promise
    });
    const mutationPromise = userAClient
      .getMutationCache()
      .build(userAClient, {
        mutationFn: () => lateMutation.promise,
        onSuccess: () => userAClient.setQueryData(['protected', 'late-mutation-a'], 'operator-a')
      })
      .execute(undefined);
    fetchMock.mockResolvedValueOnce(sessionResponse(userB));

    convergence.notify?.();
    const userBClient = clients.at(-1);
    lateQuery.resolve('operator-a');
    lateMutation.resolve();

    await expect(queryPromise).rejects.toThrow();
    await mutationPromise;
    await screen.findByText('operator-b');
    expect(userAClient.getQueryData(['protected', 'late-mutation-a'])).toBe('operator-a');
    expect(userBClient?.getQueryData(['protected', 'late-query-a'])).toBeUndefined();
    expect(userBClient?.getQueryData(['protected', 'late-mutation-a'])).toBeUndefined();
  });

  it('updates the refreshed lifetime in the current QueryClient before retrying a safe read', async () => {
    const clients: QueryClient[] = [];
    const refreshed = { ...userA, expiresAt: '2030-01-01T00:30:00.000Z' };
    sessionApi.refreshSession.mockResolvedValue(refreshed);
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    renderRuntime(clients);
    fireEvent.click(screen.getByRole('button', { name: 'Publish user A' }));
    const currentClient = clients.at(-1);
    convergence.broadcast.mockClear();

    await expect(apiFetch('/api/protected')).resolves.toMatchObject({ status: 200 });

    await waitFor(() => expect(clients.at(-1)?.getQueryData(sessionQueryKey)).toEqual(refreshed));
    expect(sessionApi.refreshSession).toHaveBeenCalledOnce();
    expect(convergence.broadcast).not.toHaveBeenCalled();
    expect(clients).toHaveLength(2);
    expect(clients.at(-1)).toBe(currentClient);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('keeps the current QueryClient when a safe-read refresh confirms the same identity', async () => {
    const clients: QueryClient[] = [];
    sessionApi.refreshSession.mockResolvedValue({ ...userA, roles: [...userA.roles] });
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    renderRuntime(clients);
    fireEvent.click(screen.getByRole('button', { name: 'Publish user A' }));
    const currentClient = clients.at(-1);
    currentClient?.setQueryData(['protected', 'workspace-a'], 'operator-a');
    convergence.broadcast.mockClear();

    await expect(apiFetch('/api/protected')).resolves.toMatchObject({ status: 200 });

    expect(sessionApi.refreshSession).toHaveBeenCalledOnce();
    expect(clients).toHaveLength(2);
    expect(clients.at(-1)).toBe(currentClient);
    expect(currentClient?.getQueryData(sessionQueryKey)).toEqual(userA);
    expect(currentClient?.getQueryData(['protected', 'workspace-a'])).toBe('operator-a');
    expect(convergence.broadcast).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('converges a failed safe-read refresh to a new anonymous QueryClient', async () => {
    const clients: QueryClient[] = [];
    sessionApi.refreshSession.mockRejectedValue(new SessionRequestError('error', { status: 200 }));
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 401 }));
    vi.stubGlobal('fetch', fetchMock);
    renderRuntime(clients);
    fireEvent.click(screen.getByRole('button', { name: 'Publish user A' }));

    await expect(apiFetch('/api/protected')).resolves.toMatchObject({ status: 401 });

    await waitFor(() => expect(clients.at(-1)?.getQueryData(sessionQueryKey)).toEqual(anonymousSession));
    expect(sessionApi.refreshSession).toHaveBeenCalledOnce();
    expect(clients).toHaveLength(3);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('keeps the current identity generation after an uncertain refresh failure', async () => {
    const clients: QueryClient[] = [];
    sessionApi.refreshSession.mockRejectedValue(new SessionRequestError('unavailable'));
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 401 }));
    vi.stubGlobal('fetch', fetchMock);
    renderRuntime(clients);
    fireEvent.click(screen.getByRole('button', { name: 'Publish user A' }));
    const currentClient = clients.at(-1);

    await expect(apiFetch('/api/protected')).resolves.toMatchObject({ status: 401 });

    expect(sessionApi.refreshSession).toHaveBeenCalledOnce();
    expect(clients.at(-1)).toBe(currentClient);
    expect(currentClient?.getQueryData(sessionQueryKey)).toEqual(userA);
  });

  it('does not let a refresh from a retired identity overwrite a newer identity', async () => {
    const clients: QueryClient[] = [];
    const refresh = deferred<UiSession>();
    sessionApi.refreshSession.mockReturnValue(refresh.promise);
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 401 }));
    vi.stubGlobal('fetch', fetchMock);
    renderRuntime(clients);
    fireEvent.click(screen.getByRole('button', { name: 'Publish user A' }));

    const request = apiFetch('/api/protected');
    await waitFor(() => expect(sessionApi.refreshSession).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole('button', { name: 'Publish anonymous' }));
    const anonymousClient = clients.at(-1);
    refresh.resolve(userB);

    await expect(request).resolves.toMatchObject({ status: 401 });
    expect(clients.at(-1)).toBe(anonymousClient);
    expect(anonymousClient?.getQueryData(sessionQueryKey)).toEqual(anonymousSession);
  });

  it('starts a separate refresh when a new identity receives 401 while the retired refresh is pending', async () => {
    const clients: QueryClient[] = [];
    const retiredRefresh = deferred<UiSession>();
    sessionApi.refreshSession.mockReturnValueOnce(retiredRefresh.promise).mockResolvedValueOnce(userB);
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 401 }));
    vi.stubGlobal('fetch', fetchMock);
    renderRuntime(clients);
    fireEvent.click(screen.getByRole('button', { name: 'Publish user A' }));

    const retiredRequest = apiFetch('/api/protected-a');
    await waitFor(() => expect(sessionApi.refreshSession).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole('button', { name: 'Publish anonymous' }));

    const currentRequest = apiFetch('/api/protected-b');
    await waitFor(() => expect(sessionApi.refreshSession).toHaveBeenCalledTimes(2));
    await expect(currentRequest).resolves.toMatchObject({ status: 401 });
    expect(clients.at(-1)?.getQueryData(sessionQueryKey)).toEqual(userB);

    retiredRefresh.resolve(userA);
    await expect(retiredRequest).resolves.toMatchObject({ status: 401 });
    expect(clients.at(-1)?.getQueryData(sessionQueryKey)).toEqual(userB);
  });

  it('retires a pending refresh when the identity runtime unmounts', async () => {
    const clients: QueryClient[] = [];
    const refresh = deferred<UiSession>();
    sessionApi.refreshSession.mockReturnValue(refresh.promise);
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 401 }));
    vi.stubGlobal('fetch', fetchMock);
    const view = renderRuntime(clients);
    fireEvent.click(screen.getByRole('button', { name: 'Publish user A' }));

    const request = apiFetch('/api/protected');
    await waitFor(() => expect(sessionApi.refreshSession).toHaveBeenCalledOnce());
    view.unmount();
    refresh.resolve(userB);

    await expect(request).resolves.toMatchObject({ status: 401 });
    expect(clients).toHaveLength(2);
  });

  it('coalesces focus and visible events into one authoritative read without rotating an unchanged identity', async () => {
    const clients: QueryClient[] = [];
    const sessionRead = deferred<Response>();
    const fetchMock = vi.fn<typeof fetch>().mockReturnValue(sessionRead.promise);
    vi.stubGlobal('fetch', fetchMock);
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    renderRuntime(clients);
    fireEvent.click(screen.getByRole('button', { name: 'Publish user A' }));
    const currentClient = clients.at(-1);
    convergence.broadcast.mockClear();

    fireEvent(document, new Event('visibilitychange'));
    expect(fetchMock).not.toHaveBeenCalled();
    visibility.mockReturnValue('visible');
    fireEvent.focus(window);
    fireEvent(document, new Event('visibilitychange'));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(fetchMock).toHaveBeenCalledWith('/api/ui/session', expect.objectContaining({ credentials: 'same-origin' }));
    sessionRead.resolve(sessionResponse(userA));
    await waitFor(() => expect(currentClient?.getQueryData(sessionQueryKey)).toEqual(userA));
    expect(clients.at(-1)).toBe(currentClient);
    expect(convergence.broadcast).not.toHaveBeenCalled();
  });

  it.each([
    ['administrator access', { ...userA, roles: ['USER'] }],
    ['account', { ...userA, username: 'operator-b' }],
    ['workspace', { ...userA, workspaceId: 'workspace-b' }]
  ])('rotates the QueryClient generation when foreground revalidation changes %s', async (boundary, changedSession) => {
    if (boundary === 'administrator access') {
      sessionApi.refreshSession.mockRejectedValueOnce(new SessionRequestError('error', { status: 200 }));
    }
    const clients: QueryClient[] = [];
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(sessionResponse(changedSession)));
    renderRuntime(clients);
    fireEvent.click(screen.getByRole('button', { name: 'Publish user A' }));
    const previousClient = clients.at(-1);
    previousClient?.setQueryData(['protected', 'admin'], 'sensitive');
    convergence.broadcast.mockClear();

    fireEvent.focus(window);

    const expected = boundary === 'administrator access' ? anonymousSession : changedSession;
    await waitFor(() => expect(clients.at(-1)?.getQueryData(sessionQueryKey)).toEqual(expected));
    expect(clients.at(-1)).not.toBe(previousClient);
    expect(clients.at(-1)?.getQueryData(['protected', 'admin'])).toBeUndefined();
    // Recovery on a rejected session retires its client locally.
    expect(convergence.broadcast).toHaveBeenCalledTimes(expected.authenticated ? 1 : 0);
  });

  it('updates only the expiry and keeps protected data in the current generation', async () => {
    const clients: QueryClient[] = [];
    const refreshed = { ...userA, expiresAt: '2030-01-01T00:30:00.000Z' };
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(sessionResponse(refreshed)));
    renderRuntime(clients);
    fireEvent.click(screen.getByRole('button', { name: 'Publish user A' }));
    const currentClient = clients.at(-1);
    currentClient?.setQueryData(['protected', 'workspace-a'], 'operator-a');
    convergence.broadcast.mockClear();

    fireEvent.focus(window);

    await waitFor(() => expect(currentClient?.getQueryData(sessionQueryKey)).toEqual(refreshed));
    expect(clients).toHaveLength(2);
    expect(clients.at(-1)).toBe(currentClient);
    expect(currentClient?.getQueryData(['protected', 'workspace-a'])).toBe('operator-a');
    expect(convergence.broadcast).not.toHaveBeenCalled();
  });

  it('ignores a foreground session read that began before a same-identity renewal', async () => {
    const clients: QueryClient[] = [];
    const staleSession = { ...userA, expiresAt: '2030-01-01T00:01:00.000Z' };
    const renewedSession = { ...userA, expiresAt: '2030-01-01T00:30:00.000Z' };
    const foregroundRead = deferred<Response>();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockReturnValueOnce(foregroundRead.promise)
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    sessionApi.refreshSession.mockResolvedValue(renewedSession);
    renderRuntime(clients);
    fireEvent.click(screen.getByRole('button', { name: 'Publish user A' }));
    const currentClient = clients.at(-1);

    fireEvent.focus(window);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    await expect(refreshBrowserSessionResult()).resolves.toMatchObject({ status: 'renewed' });
    foregroundRead.resolve(sessionResponse(staleSession));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    await waitFor(() => expect(currentClient?.getQueryData(sessionQueryKey)).toEqual(renewedSession));
    expect(clients).toHaveLength(2);
  });

  it.each([401, 403])('retires the current identity after an authoritative %s rejection', async status => {
    const clients: QueryClient[] = [];
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status })));
    renderRuntime(clients);
    fireEvent.click(screen.getByRole('button', { name: 'Publish user A' }));

    fireEvent.focus(window);

    await waitFor(() => expect(clients.at(-1)?.getQueryData(sessionQueryKey)).toEqual(anonymousSession));
    expect(sessionApi.refreshSession).not.toHaveBeenCalled();
  });

  it('keeps the current generation after an uncertain foreground read failure', async () => {
    const clients: QueryClient[] = [];
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockRejectedValue(new TypeError('offline with credential=secret')));
    renderRuntime(clients);
    fireEvent.click(screen.getByRole('button', { name: 'Publish user A' }));
    const currentClient = clients.at(-1);

    fireEvent.focus(window);

    await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    expect(clients.at(-1)).toBe(currentClient);
    expect(currentClient?.getQueryData(sessionQueryKey)).toEqual(userA);
  });

  it('ignores a late foreground response after identity rotation and after unmount', async () => {
    const clients: QueryClient[] = [];
    const firstRead = deferred<Response>();
    const secondRead = deferred<Response>();
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>().mockReturnValueOnce(firstRead.promise).mockReturnValueOnce(secondRead.promise)
    );
    const view = renderRuntime(clients);
    fireEvent.click(screen.getByRole('button', { name: 'Publish user A' }));

    fireEvent.focus(window);
    await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    fireEvent.click(screen.getByRole('button', { name: 'Publish anonymous' }));
    const anonymousClient = clients.at(-1);
    const firstSignal = vi.mocked(fetch).mock.calls[0]?.[1]?.signal;

    fireEvent.focus(window);
    expect(firstSignal?.aborted).toBe(true);
    firstRead.resolve(sessionResponse(userB));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    view.unmount();
    const secondSignal = vi.mocked(fetch).mock.calls[1]?.[1]?.signal;
    expect(secondSignal?.aborted).toBe(true);
    secondRead.resolve(sessionResponse(userB));
    await Promise.all([firstRead.promise, secondRead.promise]);
    expect(clients.at(-1)).toBe(anonymousClient);
  });
});

function renderRuntime(clients: QueryClient[]) {
  const createQueryClient = () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    clients.push(client);
    return client;
  };
  return render(
    <SessionQueryRuntime createQueryClient={createQueryClient}>
      {runtime => (
        <QueryClientProvider key={runtime.generation} client={runtime.queryClient}>
          <RuntimeProbe runtime={runtime} />
        </QueryClientProvider>
      )}
    </SessionQueryRuntime>
  );
}

function renderRuntimeWithSessionProvider(clients: QueryClient[]) {
  const createQueryClient = () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    clients.push(client);
    return client;
  };
  return render(
    <SessionQueryRuntime createQueryClient={createQueryClient}>
      {runtime => (
        <QueryClientProvider key={runtime.generation} client={runtime.queryClient}>
          <SessionReadProbe />
        </QueryClientProvider>
      )}
    </SessionQueryRuntime>
  );
}

function SessionReadProbe() {
  const client = useQueryClient();
  const [session, setSession] = useState<UiSession>();
  useEffect(() => {
    void client
      .fetchQuery({ queryKey: sessionQueryKey, queryFn: () => getSession() })
      .then(setSession, () => setSession(undefined));
  }, [client]);
  return <output>{session?.username ?? 'none'}</output>;
}

function RuntimeProbe({ runtime }: { runtime: SessionQueryRuntimeValue }) {
  const mountedClient = useQueryClient();
  const replaceIdentity = useSessionIdentityBoundary();
  return (
    <>
      <output data-testid="client-match">{mountedClient === runtime.queryClient ? 'same' : 'different'}</output>
      <button type="button" onClick={() => replaceIdentity(userA)}>
        Publish user A
      </button>
      <button type="button" onClick={() => replaceIdentity(anonymousSession)}>
        Publish anonymous
      </button>
      <button type="button" onClick={() => replaceIdentity(userB)}>
        Publish user B
      </button>
    </>
  );
}

function authenticatedSession(username: string, workspaceId: string): UiSession {
  return { authenticated: true, username, workspaceId, roles: ['ADMIN'], expiresAt: null };
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>(fulfill => {
    resolve = fulfill;
  });
  return { promise, resolve };
}

function sessionResponse(session: UiSession) {
  const data = { ...session, roles: session.roles.map(role => role.toLowerCase()) };
  return new Response(JSON.stringify({ code: 0, msg: null, data }), { status: 200 });
}

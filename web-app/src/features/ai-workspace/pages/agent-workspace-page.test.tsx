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

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { BasicLayout } from '@/layout/basic/basic-layout';
import type { AgentWorkspaceViewModel } from '../model/agent-workspace-view-model';
import { AgentWorkspacePage } from './agent-workspace-page';

const api = vi.hoisted(() => ({
  owner: { username: 'alice', workspaceId: 'shop', roles: ['USER'] },
  sessions: vi.fn().mockResolvedValue([]),
  chat: vi.fn()
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { resolvedLanguage: 'en' } })
}));
vi.mock('@/core/auth/session-context', () => ({ useSession: () => ({ session: api.owner }) }));
vi.mock('../api/agent-gateway-api', async importOriginal => ({
  ...(await importOriginal<typeof import('../api/agent-gateway-api')>()),
  listAgentSessions: api.sessions,
  streamAgentChat: api.chat
}));
vi.mock('@/layout/shell/hertzbeat-shell', () => ({
  HertzBeatShell: () => <Outlet key={useLocation().pathname} />
}));
vi.mock('../components/agent-workspace-view', () => ({
  AgentWorkspaceView: ({ controller }: { controller: AgentWorkspaceViewModel }) => {
    const navigate = useNavigate();
    return (
      <>
        <input
          aria-label="Message"
          value={controller.composer}
          onChange={e => controller.actions.setComposer(e.target.value)}
        />
        <button onClick={() => void navigate('/dashboard')}>Leave</button>
        <button onClick={() => void controller.actions.send()}>Send</button>
        <button onClick={() => controller.actions.newInvestigation()}>New</button>
        <button onClick={() => void navigate('/ai?source=entity&entityId=7')}>Entity</button>
        <button onClick={() => void navigate('/ai?source=entity&entityId=bad')}>Invalid</button>
        <button
          onClick={() =>
            void navigate('/ai', {
              state: {
                logFindings: {
                  workspace: 'shop',
                  reader: 'alice',
                  items: [{ title: 'Example', snapshot: JSON.stringify({ kind: 'log', title: 'Example' }) }]
                }
              }
            })
          }
        >
          Logs
        </button>
        <button onClick={() => void navigate(-1)}>Back</button>
      </>
    );
  }
}));

function Dashboard() {
  const navigate = useNavigate();
  return <button onClick={() => void navigate('/ai')}>Open chat</button>;
}

function mount(path = '/ai') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = () => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route element={<BasicLayout />}>
            <Route path="/ai" element={<AgentWorkspacePage />} />
            <Route path="/dashboard" element={<Dashboard />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  const rendered = render(view());
  return () => rendered.rerender(view());
}

const composer = () => screen.findByRole('textbox', { name: 'Message' });
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
async function typeMessage(value: string) {
  fireEvent.change(await composer(), { target: { value } });
}

describe('ordinary AI conversations in the signed-in shell', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.owner = { username: 'alice', workspaceId: 'shop', roles: ['USER'] };
  });
  afterEach(cleanup);

  it('does not fetch chat in the background before the workspace is opened', async () => {
    mount('/dashboard');
    expect(api.sessions).not.toHaveBeenCalled();
    click('Open chat');
    expect(await composer()).toHaveValue('');
    await waitFor(() => expect(api.sessions).toHaveBeenCalledOnce());
  });

  it('keeps an unsent message across routes and forgets it after an explicit reset', async () => {
    mount();
    await typeMessage('Review the payment backlog');
    click('Leave');
    click('Open chat');
    expect(await composer()).toHaveValue('Review the payment backlog');
    expect(api.sessions).toHaveBeenCalledOnce();
    click('New');
    click('Leave');
    click('Open chat');
    expect(await composer()).toHaveValue('');
    expect(api.chat).not.toHaveBeenCalled();
  });

  it.each(['Entity', 'Invalid', 'Logs'])('keeps the ordinary text out of a %s handoff', async kind => {
    mount();
    await typeMessage('ordinary');
    click(kind);
    expect(await composer()).toHaveValue('');
    await typeMessage('scoped question');
    click('Back');
    expect(await composer()).toHaveValue('ordinary');
  });

  it.each([{ username: 'bob' }, { workspaceId: 'operations' }])(
    'discards the old draft on identity change %o',
    async next => {
      const refresh = mount();
      await typeMessage('private to this session');
      click('Leave');
      api.owner = { ...api.owner, ...next };
      refresh();
      click('Open chat');
      expect(await composer()).toHaveValue('');
    }
  );

  it('keeps the original stream alive across navigation and aborts it when the owner changes', async () => {
    let stream: AbortSignal | undefined;
    api.chat.mockImplementation((_request, _publish, { signal }: { signal: AbortSignal }) => {
      stream = signal;
      return new Promise<void>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
      });
    });
    const refresh = mount();
    await typeMessage('Review the timing');
    click('Send');
    await waitFor(() => expect(stream).toBeDefined());
    click('Leave');
    expect(stream?.aborted).toBe(false);
    click('Open chat');
    expect(await composer()).toHaveValue('');
    expect(api.chat).toHaveBeenCalledOnce();
    api.owner = { ...api.owner, username: 'bob' };
    refresh();
    await waitFor(() => expect(stream?.aborted).toBe(true));
  });
});

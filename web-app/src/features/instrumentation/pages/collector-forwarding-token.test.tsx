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
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App, ConfigProvider } from 'antd';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { IntakeProfile } from '../model/instrumentation-v2-contract';
import { CollectorForwardingToken } from './collector-forwarding-token';

const admin = vi.hoisted(() => ({
  roles: ['ADMIN'],
  workspaceId: 'default',
  username: 'operator',
  authenticated: true
}));
const issue = vi.hoisted(() => vi.fn());
vi.mock('../api/instrumentation-token-api', () => ({ generateCollectorIntakeAccessToken: issue }));
vi.mock('@/core/auth/session-context', () => ({ useSession: () => ({ session: admin }) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const hybrid: IntakeProfile = {
  id: 'collector:west',
  kind: 'hertzbeat_collector',
  availability: 'available',
  gateway: 'collector',
  collectorId: 'west',
  supportedTransports: ['http_protobuf'],
  endpoints: { http_protobuf: { url: 'https://west.example.test', security: 'tls' } },
  authentication: 'bearer_token',
  authorizationHeader: 'Authorization'
};
const action = 'instrumentation.token.forwardingTitle';
const btn = (name: string) => screen.getByRole('button', { name });
const setup = (profile: IntakeProfile = hybrid) => (
  <ConfigProvider theme={{ token: { motion: false } }}>
    <App>
      <CollectorForwardingToken profile={profile} />
    </App>
  </ConfigProvider>
);

beforeEach(() => {
  vi.resetAllMocks();
  admin.roles = ['ADMIN'];
  admin.workspaceId = 'default';
  admin.authenticated = true;
});
afterEach(cleanup);

it('issues a separate server-facing credential only after confirmation for the selected collector', async () => {
  issue.mockResolvedValue({ id: 'generated', token: 'test-upstream-only' });
  render(setup());
  fireEvent.click(btn(action));
  await waitFor(() => expect(screen.getByText('west')).toBeVisible());
  expect(screen.getByText('instrumentation.token.forwardingHelp')).toBeVisible();
  expect(issue).not.toHaveBeenCalled();
  fireEvent.click(btn('instrumentation.token.generate'));
  const secret = await screen.findByLabelText('token.mask');
  expect(secret).toHaveAttribute('type', 'password');
  expect(secret).toHaveValue('test-upstream-only');
  expect(screen.queryByText('test-upstream-only')).toBeNull();
  expect(issue).toHaveBeenCalledExactlyOnceWith({ collectorId: 'west', workspaceId: 'default', expireSeconds: 604800 });
  expect(screen.queryByRole('button', { name: 'Close' })).toBeNull();
  fireEvent.click(btn('instrumentation.token.acknowledge'));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(btn(action)).toHaveFocus();
  fireEvent.click(btn(action));
  expect(screen.queryByLabelText('token.mask')).toBeNull();
});

it('does not admit generation for a server, external, unavailable, anonymous or workspace-less selection', () => {
  const view = render(setup({ ...hybrid, kind: 'external_otel_collector', gateway: 'external' }));
  expect(screen.queryByRole('button')).toBeNull();
  for (const profile of [
    { ...hybrid, kind: 'server' as const },
    { ...hybrid, availability: 'unavailable' as const },
    { ...hybrid, collectorId: undefined }
  ]) {
    view.rerender(setup(profile));
    expect(screen.queryByRole('button')).toBeNull();
  }
  admin.roles = ['USER'];
  view.rerender(setup());
  expect(screen.queryByRole('button')).toBeNull();
  admin.roles = ['ADMIN'];
  admin.workspaceId = '';
  view.rerender(setup());
  expect(screen.queryByRole('button')).toBeNull();
  admin.workspaceId = 'default';
  admin.authenticated = false;
  view.rerender(setup());
  expect(screen.queryByRole('button')).toBeNull();
  expect(issue).not.toHaveBeenCalled();
});

it('keeps a failed request retryable without displaying the server response', async () => {
  issue
    .mockRejectedValueOnce(new Error('private error text'))
    .mockResolvedValueOnce({ id: 'generated', token: 'new-upstream-only' });
  render(setup());
  fireEvent.click(btn(action));
  fireEvent.click(btn('instrumentation.token.generate'));
  await waitFor(() => expect(screen.getByText('instrumentation.token.generateError')).toBeVisible());
  expect(screen.queryByText('private error text')).toBeNull();
  fireEvent.click(btn('instrumentation.token.generate'));
  expect(await screen.findByLabelText('token.mask')).toHaveValue('new-upstream-only');
  expect(issue).toHaveBeenCalledTimes(2);
});

it('retires an in-flight receipt if the active workspace changes', async () => {
  let finish!: (value: { id: string; token: string }) => void;
  const pending = new Promise(resolve => {
    finish = resolve;
  });
  issue.mockReturnValueOnce(pending);
  const view = render(setup());
  fireEvent.click(btn(action));
  const generate = btn('instrumentation.token.generate');
  fireEvent.click(generate);
  fireEvent.click(generate);
  expect(issue).toHaveBeenCalledOnce();
  admin.workspaceId = 'other';
  view.rerender(setup());
  await act(async () => {
    finish({ id: 'generated', token: 'late-secret' });
    await pending;
  });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByLabelText('token.mask')).toBeNull();
});

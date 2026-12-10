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
import { expect, it, vi } from 'vitest';
import { apiMessagePostWithErrorEnvelope } from '@/core/http/api-message';
import {
  forgetBrowserOperator,
  openBrowserSession,
  operatorCommand,
  parseBrowserSessions
} from './browser-session-api';
import { sessionStatus } from '../model/browser-session-contract';
vi.mock('@/core/http/api-message', () => ({ apiMessageGet: vi.fn(), apiMessagePostWithErrorEnvelope: vi.fn() }));
const value = {
  id: 'synthetic',
  name: 'Fixture',
  loginUrl: 'https://fixture.invalid',
  targetOrigin: 'https://fixture.invalid',
  readyText: 'Workspace',
  authOrigins: [],
  credentialRef: '',
  retentionMinutes: 60,
  generation: 1,
  status: 'READY' as const,
  checkedAt: 1,
  validUntil: 100,
  issueSequence: 0
};
it('rejects secret-bearing API shapes and keeps expiry distinct from a successful last check', () => {
  expect(parseBrowserSessions({ encryptionReady: true, sessions: [value] }).sessions).toHaveLength(1);
  expect(() =>
    parseBrowserSessions({ encryptionReady: true, sessions: [{ ...value, storageState: { cookies: [] } }] })
  ).toThrow();
  expect(sessionStatus(value, 101)).toBe('EXPIRED');
  expect(sessionStatus(value, 99)).toBe('READY');
});

it('binds discovery and reconnect to the fresh client that opened each operator', async () => {
  const post = vi.mocked(apiMessagePostWithErrorEnvelope);
  const clients = new Set<string>();
  for (const id of ['first', 'second']) {
    const opened = { id, expiresAt: Date.now() + 600_000 };
    post.mockResolvedValueOnce(opened);
    await expect(openBrowserSession('session')).resolves.toEqual(opened);
    expect(post).toHaveBeenLastCalledWith('/api/browser-sessions/session/open', { clientId: expect.any(String) });
    const { clientId } = post.mock.lastCall![1] as { clientId: string };
    clients.add(clientId);
    const route = '/api/browser-sessions/operators/' + id;
    const desktop = {
      provider: 'neko',
      serverUrl: route + '/desktop/' + clientId,
      sessionId: 'viewer',
      width: 1120,
      height: 720
    };
    post.mockResolvedValue({ desktop, origin: 'https://fixture.invalid' });
    for (let request = 0; request < 2; request++) {
      await expect(operatorCommand(id, { type: 'frame' })).resolves.toMatchObject({ desktop });
      expect(post).toHaveBeenLastCalledWith(route + '/command', { type: 'frame', clientId });
    }
    forgetBrowserOperator(id);
  }
  expect(clients.size).toBe(2);
});

it.each([
  'https://elsewhere.invalid{path}',
  '//elsewhere.invalid{path}',
  'http://user@example.invalid{path}',
  '{path}?query=x',
  '{path}#fragment',
  '{path}/../other',
  '/api/other',
  '/api/browser-sessions/operators/other/desktop/{client}',
  '/api/browser-sessions/operators/fixture/desktop/other'
])('rejects a desktop outside the exact proxy route and prevents downgrade (%s)', async candidate => {
  const post = vi.mocked(apiMessagePostWithErrorEnvelope);
  post.mockResolvedValueOnce({ id: 'fixture', expiresAt: Date.now() + 600_000 });
  await openBrowserSession('session');
  const { clientId } = post.mock.lastCall![1] as { clientId: string };
  const path = '/api/browser-sessions/operators/fixture/desktop/' + clientId;
  const serverUrl = candidate.replace('{path}', path).replace('{client}', clientId);
  post.mockResolvedValueOnce({
    desktop: { provider: 'neko', serverUrl, sessionId: 'viewer', width: 100, height: 100 }
  });
  await expect(operatorCommand('fixture', { type: 'frame' })).rejects.toThrow();
  post.mockResolvedValueOnce({ image: 'eA==' });
  await expect(operatorCommand('fixture', { type: 'frame' })).rejects.toThrow('OPERATOR_UNAVAILABLE');
  const count = post.mock.calls.length;
  await expect(operatorCommand('fixture', { type: 'click', x: 1, y: 1 })).rejects.toThrow();
  expect(post).toHaveBeenCalledTimes(count);
  forgetBrowserOperator('fixture');
});

it('recognizes only an empty successful screenshot reply as a pending document', async () => {
  const post = vi.mocked(apiMessagePostWithErrorEnvelope);
  post.mockResolvedValueOnce({ id: 'waiting', expiresAt: Date.now() + 600_000 });
  await openBrowserSession('session');
  post.mockResolvedValueOnce({});
  await expect(operatorCommand('waiting', { type: 'frame' })).resolves.toEqual({});
  post.mockResolvedValueOnce({ width: 100 });
  await expect(operatorCommand('waiting', { type: 'frame' })).rejects.toThrow('OPERATOR_UNAVAILABLE');
  forgetBrowserOperator('waiting');
});

it('rejects mixed transports, unsupported providers and extra desktop fields', async () => {
  const post = vi.mocked(apiMessagePostWithErrorEnvelope);
  post.mockResolvedValueOnce({ id: 'fixture', expiresAt: Date.now() + 600_000 });
  await openBrowserSession('session');
  const { clientId } = post.mock.lastCall![1] as { clientId: string };
  const desktop = {
    provider: 'neko',
    sessionId: 'viewer',
    width: 100,
    height: 100,
    serverUrl: '/api/browser-sessions/operators/fixture/desktop/' + clientId
  };
  for (const reply of [
    { desktop, image: 'eA==' },
    { desktop: { ...desktop, provider: 'other' } },
    { desktop: { ...desktop, token: 'fixture' } }
  ]) {
    post.mockResolvedValueOnce(reply);
    await expect(operatorCommand('fixture', { type: 'frame' })).rejects.toThrow();
  }
  forgetBrowserOperator('fixture');
});

it('accepts an authorized internal HTTP origin with either transport and exposes only its origin', async () => {
  const post = vi.mocked(apiMessagePostWithErrorEnvelope);
  post.mockResolvedValueOnce({ id: 'internal', expiresAt: Date.now() + 600_000 });
  await openBrowserSession('session');
  const { clientId } = post.mock.lastCall![1] as { clientId: string };
  post.mockResolvedValueOnce({ image: 'eA==', origin: 'http://127.0.0.1:8080' });
  await expect(operatorCommand('internal', { type: 'frame' })).resolves.toMatchObject({
    origin: 'http://127.0.0.1:8080'
  });
  post.mockResolvedValueOnce({
    desktop: {
      provider: 'neko',
      sessionId: 'viewer',
      width: 1280,
      height: 720,
      serverUrl: '/api/browser-sessions/operators/internal/desktop/' + clientId
    },
    origin: 'http://intranet:8080/login?next=fixture'
  });
  await expect(operatorCommand('internal', { type: 'frame' })).resolves.toMatchObject({
    origin: 'http://intranet:8080'
  });
  forgetBrowserOperator('internal');
});

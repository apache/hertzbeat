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
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WorkflowBrowserWorkspace } from './workflow-browser-workspace';
import { WorkflowRuntimeCanvas } from './workflow-runtime-canvas';
const api = vi.hoisted(() => ({
  list: vi.fn(),
  command: vi.fn(),
  fetch: vi.fn<(path: string, input?: RequestInit) => Promise<Response>>()
}));
const runId = '11111111-1111-4111-8111-111111111111';
const origin = 'https://analytics.example:443';
let roles: string[];
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));
vi.mock('@/core/auth/session-context', () => ({
  useSession: () => ({ session: { authenticated: true, roles }, loading: false })
}));
vi.mock('@/core/http/http-client', () => ({ apiFetch: api.fetch }));
vi.mock('../api/browser-workspace-api', async importOriginal => ({
  ...(await importOriginal<typeof import('../api/browser-workspace-api')>()),
  loadBrowserWorkspaces: api.list,
  browserWorkspaceCommand: api.command
}));
beforeEach(() => {
  roles = ['ADMIN'];
  const expiresAt = Date.now() + 120000;
  api.fetch.mockImplementation(() =>
    Promise.resolve(
      Response.json({
        code: 0,
        data: {
          status: 'READY',
          capability: 'VERIFIED',
          code: 'BROWSER_TARGET_AUTHORIZATION_REQUIRED',
          expiresAt,
          policyRevision: '1',
          pending: [
            {
              requestId: '22222222-2222-4222-8222-222222222222',
              targetId: 'browser',
              origin,
              kind: 'PRIVATE_RESOURCE',
              navigation: null,
              resourceType: 'xhr',
              addresses: ['192.0.2.1'],
              port: 443,
              addressSetFingerprint: 'a'.repeat(64),
              executorZone: 'main',
              eligibility: 'APPROVABLE',
              expiresAt,
              canPersist: false
            }
          ]
        }
      })
    )
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
});
const pendingPath = (scope: string) => `/api/browser-domain-approvals/runs/${runId}/scopes/${scope}/pending`;
function expectOnlyApprovalReads(scope: string) {
  expect(api.fetch).toHaveBeenCalled();
  for (const [path, input] of api.fetch.mock.calls)
    expect([path, input?.method ?? 'GET']).toEqual([pendingPath(scope), 'GET']);
}
function open(readOnly = false) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <WorkflowBrowserWorkspace runId={runId} readOnly={readOnly} close={vi.fn()} />
    </QueryClientProvider>
  );
}
async function chooseScope(scope: string) {
  fireEvent.mouseDown(screen.getByRole('combobox'));
  fireEvent.click(await screen.findByText(scope, { selector: '.ant-select-item-option-content' }));
}
it('reads the optional domain request for the displayed trial directly from its trajectory', async () => {
  const runPath = `/api/inspection-workflows/runs/${runId}`;
  const scope = 'root:open';
  const workflowId = '33333333-3333-4333-8333-333333333333';
  const pending = api.fetch.getMockImplementation()!;
  const transport =
    await vi.importActual<typeof import('../api/browser-workspace-api')>('../api/browser-workspace-api');
  api.list.mockImplementation(transport.loadBrowserWorkspaces);
  api.fetch.mockImplementation(async (path, init) => {
    if (path === pendingPath(encodeURIComponent(scope))) return pending(path, init);
    if (path === `${runPath}/browser-workspaces`) return Response.json({ code: 0, data: [scope] });
    if (path === `${runPath}/trajectory`)
      return Response.json({
        name: 'Trial',
        counts: { passed: 0, failed: 0, incomplete: 0 },
        checks: [],
        deliveries: []
      });
    if (path === `${runPath}/actions` || path === `${runPath}/events`) return Response.json({ code: 0, data: [] });
    if (path !== runPath) throw new Error(`Unexpected trial request ${path}`);
    return Response.json({
      code: 0,
      data: {
        id: runId,
        workflowId,
        workflowRef: `${workflowId}@1`,
        status: 'RUNNING',
        snapshotJson: '{}',
        inputsJson: '{}',
        outputsJson: null,
        timeoutMs: 60000,
        errorCode: null,
        processCleaned: false,
        cancelRequested: false,
        createdAt: 1,
        startedAt: 2,
        finishedAt: null
      }
    });
  });
  const recording = { open: vi.fn(), targets: [], begin: vi.fn(), insert: vi.fn() };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <WorkflowRuntimeCanvas runId={runId} initialTrajectory recording={recording} back={vi.fn()} />
    </QueryClientProvider>
  );
  const trajectory = await screen.findByRole('region', { name: 'inspection.execution.trajectory' });
  fireEvent.click(within(trajectory).getByRole('button', { name: 'inspection.browser.title' }));
  const drawer = within(await screen.findByRole('dialog'));
  expect(await drawer.findByText(origin)).toBeVisible();
  expect(drawer.getByRole('button', { name: 'browserDomain.approvals.deny' })).toBeEnabled();
  expect(api.list).toHaveBeenCalledWith(runId);
  expect(api.fetch.mock.calls.map(([path]) => path)).toContain(pendingPath(encodeURIComponent(scope)));
  expect(api.fetch.mock.calls.every(([, request]) => (request?.method ?? 'GET') === 'GET')).toBe(true);
  expect(api.command).not.toHaveBeenCalled();
  expect(recording.open).not.toHaveBeenCalled();
});
it('shows pending approvals for the first lone live scope without selecting it for control or deciding', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  api.list.mockResolvedValueOnce([]).mockResolvedValue(['open-node']);
  const drawer = open();
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(api.fetch).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(await screen.findByText(origin)).toBeVisible();
  expect(screen.getByRole('button', { name: 'inspection.browser.take' })).toBeDisabled();
  drawer.unmount();
  expectOnlyApprovalReads('open-node');
  expect(api.command).not.toHaveBeenCalled();
});
it.each([
  { first: ['left', 'right'], next: ['right'], last: 'right' },
  { first: ['left'], next: ['right'], last: 'right' },
  { first: ['left'], next: [], last: 'left' },
  { first: ['left'], next: ['left', 'right'], last: 'left' }
])('requires a scope choice after the listing changes from $first to $next', async ({ first, next, last }) => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  api.list.mockResolvedValueOnce(first).mockResolvedValueOnce(next).mockResolvedValue([last]);
  open(true);
  await act(() => vi.advanceTimersByTimeAsync(1));
  if (first.length === 1) expect(await screen.findByText(origin)).toBeVisible();
  else expect(api.fetch).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(screen.queryByText(origin)).not.toBeInTheDocument();
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(screen.queryByText(origin)).not.toBeInTheDocument();
  await chooseScope(last);
  expect(await screen.findByText(origin)).toBeVisible();
  expect(api.fetch.mock.lastCall?.[0]).toBe(pendingPath(last));
  expect(api.command).not.toHaveBeenCalled();
});
it('keeps the approval permission check for an unambiguous workspace', async () => {
  roles = ['USER'];
  api.list.mockResolvedValue(['open-node']);
  open(true);
  expect(await screen.findByText('browserDomain.approvals.permission')).toBeVisible();
  expect(api.fetch).not.toHaveBeenCalled();
  expect(api.command).not.toHaveBeenCalled();
});
it('honors an explicit scope in a multi-scope run and requires a fresh choice after it expires', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  api.list.mockResolvedValueOnce(['left', 'right']).mockResolvedValueOnce(['left']).mockResolvedValue(['right']);
  open();
  await act(() => vi.advanceTimersByTimeAsync(0));
  await chooseScope('right');
  expect(await screen.findByText(origin)).toBeVisible();
  expect(screen.getByRole('button', { name: 'inspection.browser.take' })).toBeEnabled();
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(screen.queryByText(origin)).not.toBeInTheDocument();
  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(screen.queryByText(origin)).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'inspection.browser.take' })).toBeDisabled();
  await chooseScope('right');
  expect(await screen.findByText(origin)).toBeVisible();
  expectOnlyApprovalReads('right');
  expect(api.command).not.toHaveBeenCalled();
});

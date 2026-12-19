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
import { act, renderHook, waitFor } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiMessageError } from '@/core/http/api-message';

const api = vi.hoisted(() => ({
  loadInstrumentationCatalog: vi.fn(),
  loadIntakeProfiles: vi.fn(),
  renderInstrumentationGuide: vi.fn(),
  detectInstrumentationSignals: vi.fn()
}));
vi.mock('../api/instrumentation-api', () => api);
const tokenApi = vi.hoisted(() => ({ generateAccessToken: vi.fn() }));
vi.mock('@/shared/access-token/access-token-generation-api', () => tokenApi);
const collectorTokenApi = vi.hoisted(() => ({ generateCollectorIntakeAccessToken: vi.fn() }));
vi.mock('../api/instrumentation-token-api', () => collectorTokenApi);
const auth = vi.hoisted(() => ({ roles: ['ADMIN'] as string[], workspaceId: 'default' }));
vi.mock('@/core/auth/session-context', () => ({
  useSession: () => ({ session: { authenticated: true, roles: auth.roles, workspaceId: auth.workspaceId } })
}));

import { selectLaunch } from '../model/instrumentation-launch';
import { useInstrumentationPageController } from './use-instrumentation-page-controller';

describe('useInstrumentationPageController', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.roles = ['ADMIN'];
  });

  it.each([
    ['ADMIN', true],
    ['GUEST', false]
  ] as const)('derives the Agentless entry from %s monitor capability', async (role, canCreate) => {
    auth.roles = [role];
    api.loadInstrumentationCatalog.mockResolvedValue(catalog);
    api.loadIntakeProfiles.mockResolvedValue({ schemaVersion: 2, status: 'unconfigured', profiles: [] });
    const { result } = renderHook(() => useInstrumentationPageController(), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.catalogState).toBe('ready'));
    expect(result.current.canCreateMonitor).toBe(canCreate);
    expect(result.current.agentlessTarget).toBe(
      canCreate ? '/monitors/new?returnTo=%2Fobservability%2Fintegration' : '/monitors'
    );
  });

  it('refreshes only destinations after setup, selects the advertised server and preserves identity', async () => {
    api.loadInstrumentationCatalog.mockResolvedValue(catalog);
    api.loadIntakeProfiles
      .mockResolvedValueOnce({ schemaVersion: 2, status: 'unconfigured', profiles: [] })
      .mockResolvedValue({
        schemaVersion: 2,
        status: 'available',
        defaultProfileId: noneProfile.id,
        profiles: [noneProfile, serverProfile]
      });
    const { result } = renderHook(() => useInstrumentationPageController(), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.profilesState).toBe('ready'));
    act(() => result.current.chooseSource('nodejs'));
    act(() => result.current.patchService({ name: 'checkout', endpoint: '/orders/{id}' }));
    act(() => result.current.setStage('configure'));
    await act(async () => result.current.refreshDestinations(true));
    expect(result.current.draft).toMatchObject({
      intakeProfileId: serverProfile.id,
      sourceKind: 'application',
      service: { name: 'checkout', endpoint: '/orders/{id}' }
    });
    expect(result.current.stage).toBe('configure');
    expect(api.loadInstrumentationCatalog).toHaveBeenCalledOnce();
    expect(api.loadIntakeProfiles).toHaveBeenCalledTimes(2);
  });

  it('clears a route when the C++ launch switches to generated spans and does not restore it later', async () => {
    const cpp = { ...recipe('cpp_sdk', 'cpp', 'generic'), method: 'sdk', environments: ['vm'] };
    api.loadInstrumentationCatalog.mockResolvedValue({
      ...catalog,
      sources: [...sources, { ...sources[1], id: 'cpp', recipeIds: [cpp.id] }],
      recipes: [...catalog.recipes, cpp]
    });
    api.loadIntakeProfiles.mockResolvedValue({
      schemaVersion: 2,
      status: 'available',
      defaultProfileId: serverProfile.id,
      profiles: [serverProfile]
    });
    api.renderInstrumentationGuide.mockResolvedValue({ schemaVersion: 2, intakeProfile: serverProfile });
    api.detectInstrumentationSignals.mockResolvedValue(detectionReceipt(1_000, 'complete', 5_000));
    const { result } = renderHook(() => useInstrumentationPageController(), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.profilesState).toBe('ready'));
    const identity = { name: 'orders', namespace: 'shop', environment: 'prod', serviceInstanceId: 'worker-1' };
    const service = { ...identity, endpoint: '/orders/{id}' };
    act(() => result.current.chooseSource('nodejs'));
    act(() => result.current.patchService(service));
    act(() => result.current.chooseSource('cpp'));
    expect(result.current.draft.service).toStrictEqual(identity);
    act(() => result.current.patchService({ endpoint: '/stale' }));
    expect(result.current.draft.service).toStrictEqual(identity);

    act(() => result.current.patchDraft({ parameters: { cmakeTarget: 'orders' } }));
    const launch = (mode: 'script' | 'systemd' | 'sample' | 'integrate') =>
      act(() => result.current.patchDraft({ parameters: selectLaunch(result.current.draft.parameters, mode) }));
    launch('script');
    act(() => result.current.patchService(service));
    launch('systemd');
    expect(result.current.draft.service).toStrictEqual(service);
    launch('sample');
    expect(result.current.draft.service).toStrictEqual(identity);
    launch('script');
    expect(result.current.draft.service).toStrictEqual(identity);
    act(() => result.current.patchService(service));
    launch('integrate');
    expect(result.current.draft.service).toStrictEqual(identity);
    expect(result.current.draft.parameters?.cmakeTarget).toBe('orders');
    await act(async () => result.current.renderGuide());
    await act(async () => result.current.detect());
    expect(api.renderInstrumentationGuide.mock.calls[0]![0].service).toStrictEqual(identity);
    expect(api.detectInstrumentationSignals.mock.calls[0]![0].service).toStrictEqual(identity);
  });

  it('blocks invalid manual tokens and refuses an endpoint substituted during rendering', async () => {
    api.loadInstrumentationCatalog.mockResolvedValue(catalog);
    api.loadIntakeProfiles.mockResolvedValue({
      schemaVersion: 2,
      status: 'available',
      defaultProfileId: serverProfile.id,
      profiles: [serverProfile]
    });
    api.renderInstrumentationGuide.mockResolvedValue({
      schemaVersion: 2,
      intakeProfile: {
        ...serverProfile,
        endpoints: { http_protobuf: { url: 'https://new.example.test', security: 'tls' } }
      }
    });
    const { result } = renderHook(() => useInstrumentationPageController(), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.profilesState).toBe('ready'));
    act(() => result.current.chooseSource('quick_start'));
    act(() => result.current.patchService({ name: 'checkout' }));
    for (const token of ['short', 'two words', 'a'.repeat(4097), 'Bearer my-test-token']) {
      act(() => result.current.setToken(token));
      expect(result.current.canRender).toBe(false);
    }
    act(() => result.current.setToken('valid-manual-token'));
    expect(result.current.canRender).toBe(true);
    await act(async () => result.current.renderGuide());
    expect(result.current.renderError).toBe(true);
    expect(result.current.guide).toBeUndefined();
  });

  it('polls once at the remaining deadline using server time and stops when the window closes', async () => {
    api.loadInstrumentationCatalog.mockResolvedValue(catalog);
    api.loadIntakeProfiles.mockResolvedValue({
      schemaVersion: 2,
      status: 'available',
      defaultProfileId: serverProfile.id,
      profiles: [serverProfile]
    });
    api.renderInstrumentationGuide.mockResolvedValue({ schemaVersion: 2, intakeProfile: serverProfile });
    const { result } = renderHook(() => useInstrumentationPageController(), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.profilesState).toBe('ready'));
    act(() => result.current.chooseSource('quick_start'));
    act(() => result.current.patchService({ name: 'checkout' }));
    await act(async () => result.current.renderGuide());
    vi.useFakeTimers();
    try {
      const startedAt = 1_000;
      const deadlineAt = startedAt + 120_000;
      api.detectInstrumentationSignals
        .mockResolvedValueOnce(detectionReceipt(startedAt, 'continue_polling'))
        .mockResolvedValueOnce(detectionReceipt(startedAt, 'continue_polling', deadlineAt - 125))
        .mockResolvedValue(detectionReceipt(startedAt, 'manual_retry', deadlineAt));
      await act(async () => result.current.detect());
      expect(result.current.detecting).toBe(true);
      const first = api.detectInstrumentationSignals.mock.calls[0]![0];
      expect(first).not.toHaveProperty('startedAt');
      await act(async () => vi.advanceTimersByTimeAsync(3000));
      expect(api.detectInstrumentationSignals).toHaveBeenLastCalledWith({ ...first, startedAt });
      await act(async () => vi.advanceTimersByTimeAsync(124));
      expect(api.detectInstrumentationSignals).toHaveBeenCalledTimes(2);
      await act(async () => vi.advanceTimersByTimeAsync(1));
      expect(api.detectInstrumentationSignals).toHaveBeenCalledTimes(3);
      expect(result.current.detecting).toBe(false);
      await act(async () => vi.advanceTimersByTimeAsync(3000));
      expect(api.detectInstrumentationSignals).toHaveBeenCalledTimes(3);
      await act(async () => result.current.detect());
      expect(api.detectInstrumentationSignals).toHaveBeenNthCalledWith(4, { ...first, startedAt });
    } finally {
      vi.useRealTimers();
    }
  });

  it('starts and resets without implicitly selecting quick start', async () => {
    api.loadInstrumentationCatalog.mockResolvedValue(catalog);
    api.loadIntakeProfiles.mockResolvedValue({
      schemaVersion: 2,
      status: 'available',
      defaultProfileId: 'server-default',
      profiles: [serverProfile]
    });
    const harness = createHarness();
    const { result } = renderHook(() => useInstrumentationPageController(), { wrapper: harness.wrapper });
    await waitFor(() => expect(result.current.catalogState).toBe('ready'));
    await waitFor(() => expect(result.current.draft.intakeProfileId).toBe('server-default'));
    expect(harness.client.getQueryData(['instrumentation', 'catalog'])).toEqual(catalog);
    expect(harness.client.getQueryData(['instrumentation', 'intake-profiles'])).toMatchObject({
      defaultProfileId: 'server-default'
    });
    expect(harness.client.getQueryData(['instrumentation', 'v2', 'catalog'])).toBeUndefined();
    expect(result.current.draft).toMatchObject({ intakeProfileId: 'server-default' });
    expect(result.current.draft.sourceKind).toBeUndefined();
    expect(result.current.draft.sourceId).toBeUndefined();
    expect(result.current.draft.recipeId).toBeUndefined();
    expect(result.current.canContinueSource).toBe(false);
    expect(result.current.sourceDirectoryRevision).toBe(0);

    act(() => result.current.chooseSource('java'));
    act(() => result.current.answerApplication('framework', 'java_jar'));
    act(() => void harness.client.setQueryData(['instrumentation', 'catalog'], { ...catalog }));
    expect(result.current.draft).toMatchObject({
      sourceId: 'java',
      sourceKind: 'application',
      language: 'java',
      framework: 'java_jar'
    });

    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const block = {
      id: 'configure',
      type: 'code' as const,
      titleKey: 'instrumentation.v2.block.configure',
      executionLocationKey: 'instrumentation.location.application',
      content: 'Authorization=valid-token-marker:${HERTZBEAT_TOKEN}',
      placeholders: ['authorizationToken' as const]
    };
    act(() => result.current.setToken('valid-token-123'));
    await act(async () => result.current.copyBlock(block));
    expect(writeText).toHaveBeenCalledWith('Authorization=valid-token-marker:valid-token-123');
    expect(block.content).toContain('${HERTZBEAT_TOKEN}');

    act(() => result.current.reset());
    expect(result.current.token).toBe('');
    expect(result.current.draft).toMatchObject({ intakeProfileId: 'server-default' });
    expect(result.current.draft.sourceKind).toBeUndefined();
    expect(result.current.draft.sourceId).toBeUndefined();
    expect(result.current.draft.recipeId).toBeUndefined();
    expect(result.current.canContinueSource).toBe(false);
    expect(result.current.sourceDirectoryRevision).toBe(1);
  });

  it('keeps the application cascade unresolved until the final compatible answer', async () => {
    api.loadInstrumentationCatalog.mockResolvedValue(catalog);
    api.loadIntakeProfiles.mockResolvedValue({
      schemaVersion: 2,
      status: 'available',
      defaultProfileId: 'server-default',
      profiles: [serverProfile]
    });
    const { result } = renderHook(() => useInstrumentationPageController(), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.catalogState).toBe('ready'));

    act(() => result.current.chooseSource('java'));
    expect(result.current.draft.recipeId).toBeUndefined();
    expect(result.current.canContinueSource).toBe(false);
    act(() => result.current.answerApplication('framework', 'spring_boot'));
    expect(result.current.draft.recipeId).toBe('java_spring');
    expect(result.current.canContinueSource).toBe(true);

    act(() => result.current.chooseSource('nodejs'));
    expect(result.current.draft).toMatchObject({ sourceId: 'nodejs', language: 'nodejs', recipeId: 'node_express' });
  });

  it('recovers a failed guide request after correcting service context without generating a token', async () => {
    api.loadInstrumentationCatalog.mockResolvedValue(catalog);
    api.loadIntakeProfiles.mockResolvedValue({
      schemaVersion: 2,
      status: 'available',
      defaultProfileId: noneProfile.id,
      profiles: [noneProfile]
    });
    const guide = { schemaVersion: 2, intakeProfile: noneProfile };
    api.renderInstrumentationGuide
      .mockRejectedValueOnce(new Error('isolated guide failure'))
      .mockResolvedValueOnce(guide);
    const { result } = renderHook(() => useInstrumentationPageController(), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.profilesState).toBe('ready'));
    act(() => {
      result.current.chooseSource('quick_start');
      result.current.setStage('configure');
    });
    act(() => result.current.patchService({ name: 'checkout' }));
    await act(async () => result.current.renderGuide());
    expect(result.current.renderError).toBe(true);
    expect(result.current.rendering).toBe(false);
    expect(result.current.guide).toBeUndefined();
    act(() => result.current.patchService({ name: 'checkout-corrected' }));
    await act(async () => result.current.renderGuide());
    expect(result.current.renderError).toBe(false);
    expect(result.current.rendering).toBe(false);
    expect(result.current.guide).toEqual(guide);
    expect(api.renderInstrumentationGuide).toHaveBeenCalledTimes(2);
    expect(api.renderInstrumentationGuide).toHaveBeenLastCalledWith(
      expect.objectContaining({ service: expect.objectContaining({ name: 'checkout-corrected' }) })
    );
    expect(tokenApi.generateAccessToken).not.toHaveBeenCalled();
    expect(collectorTokenApi.generateCollectorIntakeAccessToken).not.toHaveBeenCalled();
  });

  it('retries an unconfirmed start and preserves the confirmed window across a failed poll', async () => {
    api.loadInstrumentationCatalog.mockResolvedValue(catalog);
    api.loadIntakeProfiles.mockResolvedValue({
      schemaVersion: 2,
      status: 'available',
      defaultProfileId: noneProfile.id,
      profiles: [noneProfile]
    });
    const guide = { schemaVersion: 2, intakeProfile: noneProfile };
    const opened = detectionReceipt(1_000, 'continue_polling');
    const detected = detectionReceipt(1_000, 'complete', 5_000);
    api.renderInstrumentationGuide.mockResolvedValue(guide);
    api.detectInstrumentationSignals
      .mockRejectedValueOnce(new Error('isolated detection failure'))
      .mockResolvedValueOnce(opened)
      .mockRejectedValueOnce(new Error('interrupted poll'))
      .mockResolvedValueOnce(detected);
    const { result } = renderHook(() => useInstrumentationPageController(), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.profilesState).toBe('ready'));
    act(() => {
      result.current.chooseSource('quick_start');
      result.current.setStage('configure');
    });
    act(() => result.current.patchService({ name: 'checkout' }));
    await act(async () => result.current.renderGuide());
    await act(async () => result.current.detect());
    expect(result.current.detectionError).toBe(true);
    expect(result.current.detecting).toBe(false);
    expect(result.current.detection).toBeUndefined();
    expect(result.current.guide).toEqual(guide);
    const firstRequest = api.detectInstrumentationSignals.mock.calls[0]![0];
    expect(firstRequest).not.toHaveProperty('startedAt');
    vi.useFakeTimers();
    try {
      await act(async () => result.current.detect());
      expect(api.detectInstrumentationSignals).toHaveBeenLastCalledWith(firstRequest);
      expect(result.current.detection).toEqual(opened);
      expect(result.current.detectionError).toBe(false);
      await act(async () => vi.advanceTimersByTimeAsync(3000));
      expect(result.current.detectionError).toBe(true);
      expect(result.current.detecting).toBe(false);
      expect(result.current.detection).toBeUndefined();
      await act(async () => vi.advanceTimersByTimeAsync(3000));
      expect(api.detectInstrumentationSignals).toHaveBeenCalledTimes(3);
      await act(async () => result.current.detect());
    } finally {
      vi.useRealTimers();
    }
    expect(result.current.detectionError).toBe(false);
    expect(result.current.detecting).toBe(false);
    expect(result.current.detection).toEqual(detected);
    expect(result.current.guide).toEqual(guide);
    const retry = { ...firstRequest, startedAt: opened.context.startedAt };
    expect(api.detectInstrumentationSignals).toHaveBeenNthCalledWith(3, retry);
    expect(api.detectInstrumentationSignals).toHaveBeenNthCalledWith(4, retry);
    expect(tokenApi.generateAccessToken).not.toHaveBeenCalled();
    expect(collectorTokenApi.generateCollectorIntakeAccessToken).not.toHaveBeenCalled();
  });

  it.each([1, 5_000, -121_000])('opens a server window after setup with browser skew of %i ms', async skew => {
    const startedAt = 1_710_000_000_000;
    api.loadInstrumentationCatalog.mockResolvedValue(catalog);
    api.loadIntakeProfiles.mockResolvedValue({
      schemaVersion: 2,
      status: 'available',
      defaultProfileId: 'server-default',
      profiles: [serverProfile]
    });
    api.renderInstrumentationGuide.mockResolvedValue({ schemaVersion: 2, intakeProfile: serverProfile });
    api.detectInstrumentationSignals.mockResolvedValue(detectionReceipt(startedAt, 'manual_retry'));
    const { result } = renderHook(() => useInstrumentationPageController(), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.catalogState).toBe('ready'));
    act(() => result.current.chooseSource('quick_start'));
    expect(result.current.draft.recipeId).toBe('telemetrygen');
    act(() => result.current.setStage('configure'));
    act(() => result.current.patchService({ name: 'checkout' }));

    await act(async () => result.current.renderGuide());
    expect(api.detectInstrumentationSignals).not.toHaveBeenCalled();
    const now = vi.spyOn(Date, 'now').mockReturnValue(startedAt + skew);
    try {
      await act(async () => result.current.detect());
      const first = api.detectInstrumentationSignals.mock.calls[0]![0];
      expect(first).not.toHaveProperty('startedAt');
      now.mockReturnValue(startedAt + skew + 300_000);
      await act(async () => result.current.detect());
      expect(api.detectInstrumentationSignals).toHaveBeenLastCalledWith({ ...first, startedAt });
    } finally {
      now.mockRestore();
    }

    act(() => result.current.goBack());
    expect(result.current.stage).toBe('source');
    expect(result.current.draft.sourceId).toBeUndefined();
    act(() => result.current.chooseSource('quick_start'));
    expect(result.current.draft.service.name).toBe('checkout');
    act(() => result.current.setStage('configure'));
    await act(async () => result.current.renderGuide());
    await act(async () => result.current.detect());
    expect(api.detectInstrumentationSignals.mock.calls.at(-1)![0]).not.toHaveProperty('startedAt');
  });

  it('starts a new observation window explicitly and retires the previous detection receipt', async () => {
    api.loadInstrumentationCatalog.mockResolvedValue(catalog);
    api.loadIntakeProfiles.mockResolvedValue({
      schemaVersion: 2,
      status: 'available',
      defaultProfileId: 'server-default',
      profiles: [serverProfile]
    });
    api.renderInstrumentationGuide.mockResolvedValue({ schemaVersion: 2, intakeProfile: serverProfile });
    const old = deferred<ReturnType<typeof detectionReceipt>>();
    const next = detectionReceipt(6_000, 'manual_retry');
    api.detectInstrumentationSignals
      .mockResolvedValueOnce(detectionReceipt(1_000, 'manual_retry'))
      .mockReturnValueOnce(old.promise)
      .mockResolvedValue(next);
    const { result } = renderHook(() => useInstrumentationPageController(), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.catalogState).toBe('ready'));
    act(() => result.current.chooseSource('quick_start'));
    act(() => result.current.patchService({ name: 'checkout' }));
    await act(async () => result.current.renderGuide());
    await act(async () => result.current.detect());
    let previous: Promise<void> | undefined;
    act(() => {
      previous = result.current.detect();
    });
    expect(api.detectInstrumentationSignals).toHaveBeenLastCalledWith(expect.objectContaining({ startedAt: 1_000 }));
    await act(async () => result.current.startNewDetection());
    expect(api.detectInstrumentationSignals.mock.calls.at(-1)![0]).not.toHaveProperty('startedAt');
    expect(result.current.detection).toEqual(next);
    await act(async () => {
      old.resolve(detectionReceipt(1_000, 'complete', 4_000));
      await previous;
    });
    expect(result.current.detection).toEqual(next);
    expect(result.current.detecting).toBe(false);
    await act(async () => result.current.detect());
    expect(api.detectInstrumentationSignals).toHaveBeenLastCalledWith(expect.objectContaining({ startedAt: 6_000 }));
  });

  it('leaves the setup guide with no active timer or transferable receipt', async () => {
    api.loadInstrumentationCatalog.mockResolvedValue(catalog);
    api.loadIntakeProfiles.mockResolvedValue({
      schemaVersion: 2,
      status: 'available',
      defaultProfileId: 'server-default',
      profiles: [serverProfile]
    });
    api.renderInstrumentationGuide.mockResolvedValue({ schemaVersion: 2, intakeProfile: serverProfile });
    api.detectInstrumentationSignals
      .mockResolvedValueOnce(detectionReceipt(1_000, 'continue_polling'))
      .mockResolvedValueOnce(detectionReceipt(8_000, 'continue_polling'));
    const { result } = renderHook(() => useInstrumentationPageController(), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.catalogState).toBe('ready'));
    act(() => result.current.chooseSource('quick_start'));
    act(() => result.current.patchService({ name: 'checkout' }));
    await act(async () => result.current.renderGuide());
    await act(async () => result.current.detect());
    expect(result.current.guide).toBeDefined();
    expect(result.current.detection).toBeDefined();
    expect(result.current.detecting).toBe(true);
    expect(result.current.detection?.context.startedAt).toBe(1_000);
    act(() => {
      result.current.leaveGuide();
    });
    expect(result.current.guide).toBeUndefined();
    expect(result.current.detection).toBeUndefined();
    expect(result.current.detecting).toBe(false);
    expect(result.current.draft.service.name).toBe('checkout');
    await act(async () => result.current.renderGuide());
    await act(async () => result.current.detect());
    expect(api.detectInstrumentationSignals.mock.calls.at(-1)![0]).not.toHaveProperty('startedAt');
    expect(result.current.detection?.context.startedAt).toBe(8_000);
  });

  it.each([
    ['name', 'cart'],
    ['namespace', 'commerce'],
    ['environment', 'staging'],
    ['serviceInstanceId', 'checkout-8'],
    ['endpoint', '/v2/checkout']
  ] as const)('retires guide, detection, and detection window when service %s changes', async (field, value) => {
    api.loadInstrumentationCatalog.mockResolvedValue(catalog);
    api.loadIntakeProfiles.mockResolvedValue({
      schemaVersion: 2,
      status: 'available',
      defaultProfileId: 'server-default',
      profiles: [serverProfile]
    });
    api.renderInstrumentationGuide.mockResolvedValue({ schemaVersion: 2, intakeProfile: serverProfile });
    api.detectInstrumentationSignals.mockResolvedValue(detectionReceipt(1_000, 'continue_polling'));
    const { result } = renderHook(() => useInstrumentationPageController(), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.catalogState).toBe('ready'));
    act(() => result.current.chooseSource('nodejs'));
    act(() => result.current.patchService({ name: 'checkout' }));
    await act(async () => result.current.renderGuide());
    await act(async () => result.current.detect());
    expect(result.current.guide).toBeDefined();
    expect(result.current.detection).toBeDefined();
    expect(result.current.detecting).toBe(true);
    const localStorageBefore = storageSnapshot(window.localStorage);
    const sessionStorageBefore = storageSnapshot(window.sessionStorage);
    const locationBefore = window.location.href;

    act(() => result.current.patchService({ [field]: value }));

    expect(result.current.draft.service[field]).toBe(value);
    expect(result.current.guide).toBeUndefined();
    expect(result.current.detection).toBeUndefined();
    expect(result.current.detecting).toBe(false);
    await act(async () => result.current.detect());
    expect(api.detectInstrumentationSignals).toHaveBeenCalledOnce();
    expect(result.current.detectionError).toBe(true);
    expect(storageSnapshot(window.localStorage)).toEqual(localStorageBefore);
    expect(storageSnapshot(window.sessionStorage)).toEqual(sessionStorageBefore);
    expect(window.location.href).toBe(locationBefore);
  });

  it('suppresses a late guide receipt after the service context epoch retires', async () => {
    api.loadInstrumentationCatalog.mockResolvedValue(catalog);
    api.loadIntakeProfiles.mockResolvedValue({
      schemaVersion: 2,
      status: 'available',
      defaultProfileId: 'server-default',
      profiles: [serverProfile]
    });
    const guideReceipt = deferred<{ schemaVersion: number; intakeProfile: typeof serverProfile }>();
    api.renderInstrumentationGuide.mockReturnValue(guideReceipt.promise);
    const { result } = renderHook(() => useInstrumentationPageController(), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.catalogState).toBe('ready'));
    act(() => result.current.chooseSource('quick_start'));
    act(() => result.current.patchService({ name: 'checkout' }));
    let rendering: Promise<void> | undefined;
    act(() => {
      rendering = result.current.renderGuide();
    });

    act(() => result.current.patchService({ environment: 'production' }));
    await act(async () => {
      guideReceipt.resolve({ schemaVersion: 2, intakeProfile: serverProfile });
      await rendering;
    });

    expect(result.current.guide).toBeUndefined();
    expect(result.current.rendering).toBe(false);
  });

  it('suppresses a late detection receipt after the service context epoch retires', async () => {
    api.loadInstrumentationCatalog.mockResolvedValue(catalog);
    api.loadIntakeProfiles.mockResolvedValue({
      schemaVersion: 2,
      status: 'available',
      defaultProfileId: 'server-default',
      profiles: [serverProfile]
    });
    api.renderInstrumentationGuide.mockResolvedValue({ schemaVersion: 2, intakeProfile: serverProfile });
    const detectionReceipt = deferred<{
      polling: { decision: 'complete'; deadlineAt: number };
      queryJumps: [];
    }>();
    api.detectInstrumentationSignals.mockReturnValue(detectionReceipt.promise);
    const { result } = renderHook(() => useInstrumentationPageController(), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.catalogState).toBe('ready'));
    act(() => result.current.chooseSource('nodejs'));
    act(() => result.current.patchService({ name: 'checkout' }));
    await act(async () => result.current.renderGuide());
    let detecting: Promise<void> | undefined;
    act(() => {
      detecting = result.current.detect();
    });

    act(() => result.current.patchService({ endpoint: '/checkout' }));
    await act(async () => {
      detectionReceipt.resolve({
        polling: { decision: 'complete', deadlineAt: Date.now() + 60_000 },
        queryJumps: []
      });
      await detecting;
    });

    expect(result.current.detection).toBeUndefined();
    expect(result.current.detecting).toBe(false);
    expect(result.current.detectionError).toBe(false);
  });

  it.each([
    ['hertzbeat_collector', 'collector', 'west'],
    ['external_otel_collector', 'external', undefined]
  ])('only accepts a destination-issued credential at a %s intake', async (kind, gateway, collectorId) => {
    const edge = { ...serverProfile, id: 'edge', kind, gateway, collectorId };
    api.loadInstrumentationCatalog.mockResolvedValue(catalog);
    api.loadIntakeProfiles.mockResolvedValue({
      schemaVersion: 2,
      status: 'available',
      defaultProfileId: serverProfile.id,
      profiles: [serverProfile, edge]
    });
    api.renderInstrumentationGuide.mockResolvedValue({ schemaVersion: 2, intakeProfile: edge });
    const { result } = renderHook(() => useInstrumentationPageController(), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.canGenerateToken).toBe(true));
    act(() => result.current.chooseSource('quick_start'));
    act(() => result.current.setStage('configure'));
    act(() => result.current.patchService({ name: 'shop' }));
    act(() => result.current.openTokenGenerator());
    const retained = result.current.generateToken;
    act(() => result.current.patchDraft({ intakeProfileId: edge.id }));
    expect(result.current.canGenerateToken).toBe(false);
    expect(result.current.requiresToken).toBe(true);
    expect(result.current.canRender).toBe(false);
    act(() => result.current.openTokenGenerator());
    act(() => result.current.updateTokenDraft({ name: 'Gateway', expireSeconds: 604800, scope: 'otlp-ingest' }));
    await act(async () => {
      await retained();
      await result.current.generateToken();
    });
    expect(tokenApi.generateAccessToken).not.toHaveBeenCalled();
    expect(result.current.tokenDraft).toBeUndefined();
    expect(result.current.token).toBe('');
    act(() => result.current.setToken('gateway-local-credential'));
    expect(result.current.canRender).toBe(true);
    await act(async () => result.current.renderGuide());
    expect(result.current.guide?.intakeProfile.id).toBe(edge.id);
    expect(JSON.stringify(api.renderInstrumentationGuide.mock.calls)).not.toContain('gateway-local-credential');
  });

  it('keeps a generated token in controller memory only and clears it at every Configure boundary', async () => {
    api.loadInstrumentationCatalog.mockResolvedValue(catalog);
    api.loadIntakeProfiles.mockResolvedValue({
      schemaVersion: 2,
      status: 'available',
      defaultProfileId: 'server-default',
      profiles: [
        serverProfile,
        {
          ...serverProfile,
          id: 'collector-edge',
          kind: 'hertzbeat_collector',
          gateway: 'collector',
          collectorId: 'edge-west'
        }
      ]
    });
    api.renderInstrumentationGuide.mockResolvedValue({ schemaVersion: 2, intakeProfile: serverProfile });
    tokenApi.generateAccessToken.mockResolvedValue({ id: 'generated', token: 'hb_generated_once' });
    const { result, unmount } = renderHook(() => useInstrumentationPageController(), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.catalogState).toBe('ready'));

    act(() => result.current.chooseSource('quick_start'));
    act(() => result.current.setStage('configure'));
    act(() => result.current.patchService({ name: 'checkout' }));
    expect(result.current.canRender).toBe(false);
    act(() => result.current.openTokenGenerator());
    act(() =>
      result.current.updateTokenDraft({ name: 'Checkout ingest', expireSeconds: 2_592_000, scope: 'otlp-ingest' })
    );
    await act(async () => result.current.generateToken());

    expect(result.current.canGenerateToken).toBe(true);
    expect(tokenApi.generateAccessToken).toHaveBeenCalledWith({
      name: 'Checkout ingest',
      expireSeconds: 2_592_000,
      scope: 'otlp-ingest'
    });
    expect(result.current.tokenDraft).toBeUndefined();
    expect(result.current.token).toBe('hb_generated_once');
    expect(result.current.canRender).toBe(true);
    await act(async () => result.current.renderGuide());
    expect(JSON.stringify(api.renderInstrumentationGuide.mock.calls)).not.toContain('hb_generated_once');

    act(() => result.current.acknowledgeGeneratedToken());
    act(() => result.current.patchService({ name: 'cart' }));
    expect(result.current.token).toBe('');
    await act(async () => result.current.generateToken());
    expect(result.current.token).toBe('');

    act(() => result.current.openTokenGenerator());
    act(() => result.current.updateTokenDraft({ name: 'Cart ingest', expireSeconds: -1, scope: 'otlp-ingest' }));
    await act(async () => result.current.generateToken());
    expect(result.current.token).toBe('hb_generated_once');
    act(() => result.current.acknowledgeGeneratedToken());
    act(() => result.current.patchDraft({ intakeProfileId: 'collector-edge' }));
    expect(result.current.token).toBe('');

    act(() => result.current.openTokenGenerator());
    act(() => result.current.updateTokenDraft({ name: 'Collector ingest', expireSeconds: -1, scope: 'otlp-ingest' }));
    await act(async () => result.current.generateToken());
    expect(tokenApi.generateAccessToken).toHaveBeenCalledTimes(2);
    expect(result.current.canGenerateToken).toBe(false);
    expect(result.current.tokenDraft).toBeUndefined();
    expect(result.current.token).toBe('');
    act(() => result.current.setToken('collector-gateway-bearer'));
    expect(result.current.token).toBe('collector-gateway-bearer');
    act(() => result.current.goBack());
    expect(result.current.stage).toBe('source');
    expect(result.current.token).toBe('');
    unmount();
  });

  it('requires acknowledgement before a generated one-time token can be destroyed by flow navigation', async () => {
    api.loadInstrumentationCatalog.mockResolvedValue(catalog);
    api.loadIntakeProfiles.mockResolvedValue({
      schemaVersion: 2,
      status: 'available',
      defaultProfileId: 'server-default',
      profiles: [serverProfile]
    });
    tokenApi.generateAccessToken.mockResolvedValue({ id: 'generated', token: 'hb_generated_once' });
    const { result } = renderHook(() => useInstrumentationPageController(), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.catalogState).toBe('ready'));
    act(() => result.current.chooseSource('quick_start'));
    act(() => result.current.setStage('configure'));
    act(() => result.current.openTokenGenerator());
    act(() => result.current.updateTokenDraft({ name: 'Collector', expireSeconds: -1, scope: 'otlp-ingest' }));
    await act(async () => result.current.generateToken());

    expect(result.current.tokenAcknowledgementRequired).toBe(true);
    act(() => {
      result.current.reset();
      result.current.goBack();
      result.current.setStage('source');
    });
    expect(result.current.stage).toBe('configure');
    expect(result.current.token).toBe('hb_generated_once');

    act(() => result.current.acknowledgeGeneratedToken());
    expect(result.current.tokenAcknowledgementRequired).toBe(false);
    act(() => result.current.reset());
    expect(result.current.stage).toBe('source');
    expect(result.current.token).toBe('');
  });

  it('renders an unauthenticated destination without creating, accepting, or requiring a token', async () => {
    api.loadInstrumentationCatalog.mockResolvedValue(catalog);
    api.loadIntakeProfiles.mockResolvedValue({
      schemaVersion: 2,
      status: 'available',
      defaultProfileId: 'external-local',
      profiles: [noneProfile, serverProfile]
    });
    api.renderInstrumentationGuide.mockResolvedValue({
      schemaVersion: 2,
      intakeProfile: noneProfile,
      secretPlaceholders: {},
      blocks: []
    });
    const { result } = renderHook(() => useInstrumentationPageController(), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.draft.intakeProfileId).toBe('external-local'));

    act(() => result.current.chooseSource('quick_start'));
    act(() => result.current.patchService({ name: 'checkout' }));
    expect(result.current.requiresToken).toBe(false);
    expect(result.current.canGenerateToken).toBe(false);
    expect(result.current.canRender).toBe(true);

    act(() => result.current.setToken('must-not-be-retained'));
    act(() => result.current.openTokenGenerator());
    await act(async () => result.current.generateToken());
    expect(result.current.token).toBe('');
    expect(result.current.tokenDraft).toBeUndefined();
    expect(tokenApi.generateAccessToken).not.toHaveBeenCalled();

    await act(async () => result.current.renderGuide());
    expect(api.renderInstrumentationGuide).toHaveBeenCalledWith(
      expect.objectContaining({ intakeProfileId: 'external-local' })
    );
    expect(JSON.stringify(api.renderInstrumentationGuide.mock.calls)).not.toContain('must-not-be-retained');
  });

  it('refuses render while the selected profile is pending, missing, or unavailable', async () => {
    api.loadInstrumentationCatalog.mockResolvedValue(catalog);
    const profilesReceipt = deferred<{
      schemaVersion: 2;
      status: 'available';
      profiles: (typeof serverProfile)[];
    }>();
    api.loadIntakeProfiles.mockReturnValue(profilesReceipt.promise);
    const harness = createHarness();
    const { result } = renderHook(() => useInstrumentationPageController(), { wrapper: harness.wrapper });
    await waitFor(() => expect(result.current.catalogState).toBe('ready'));

    act(() => result.current.chooseSource('quick_start'));
    act(() => result.current.patchService({ name: 'checkout' }));
    act(() => result.current.patchDraft({ intakeProfileId: 'selected-profile' }));
    expect(result.current.canRender).toBe(false);

    act(() => profilesReceipt.resolve({ schemaVersion: 2, status: 'available', profiles: [serverProfile] }));
    await waitFor(() => expect(result.current.profilesState).toBe('ready'));
    expect(result.current.canRender).toBe(false);

    act(
      () =>
        void harness.client.setQueryData(['instrumentation', 'intake-profiles'], {
          schemaVersion: 2,
          status: 'available',
          profiles: [
            {
              id: 'selected-profile',
              kind: 'external_otel_collector',
              availability: 'unavailable',
              supportedTransports: [],
              endpoints: {},
              authorizationHeader: null,
              errorCode: 'intake_profile_unavailable'
            }
          ]
        })
    );
    expect(result.current.canRender).toBe(false);

    act(
      () =>
        void harness.client.setQueryData(['instrumentation', 'intake-profiles'], {
          schemaVersion: 2,
          status: 'available',
          profiles: [{ ...noneProfile, id: 'selected-profile' }]
        })
    );
    await waitFor(() => expect(result.current.canRender).toBe(true));
  });

  it('retires a bearer token and retained token commands when the destination changes to no auth', async () => {
    api.loadInstrumentationCatalog.mockResolvedValue(catalog);
    api.loadIntakeProfiles.mockResolvedValue({
      schemaVersion: 2,
      status: 'available',
      defaultProfileId: 'server-default',
      profiles: [serverProfile, noneProfile]
    });
    const { result } = renderHook(() => useInstrumentationPageController(), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.draft.intakeProfileId).toBe('server-default'));

    const retainedSetToken = result.current.setToken;
    act(() => result.current.setToken('existing-otlp-token'));
    expect(result.current.token).toBe('existing-otlp-token');
    act(() => result.current.patchDraft({ intakeProfileId: 'external-local' }));
    expect(result.current.token).toBe('');
    expect(result.current.requiresToken).toBe(false);

    act(() => retainedSetToken('late-bearer-token'));
    expect(result.current.token).toBe('');
  });

  it('rejects a retained manual token command after switching between Bearer destinations', async () => {
    api.loadInstrumentationCatalog.mockResolvedValue(catalog);
    api.loadIntakeProfiles.mockResolvedValue({
      schemaVersion: 2,
      status: 'available',
      defaultProfileId: 'server-default',
      profiles: [
        serverProfile,
        { ...serverProfile, id: 'collector-edge', kind: 'hertzbeat_collector', gateway: 'collector' }
      ]
    });
    const { result } = renderHook(() => useInstrumentationPageController(), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.draft.intakeProfileId).toBe('server-default'));

    const retainedSetToken = result.current.setToken;
    act(() => result.current.setToken('server-token'));
    act(() => result.current.patchDraft({ intakeProfileId: 'collector-edge' }));
    expect(result.current.token).toBe('');

    act(() => retainedSetToken('late-server-token'));
    expect(result.current.token).toBe('');
  });

  it.each(['USER', 'GUEST'])('keeps manual token entry available without admitting generation for %s', async role => {
    auth.roles = [role];
    api.loadInstrumentationCatalog.mockResolvedValue(catalog);
    api.loadIntakeProfiles.mockResolvedValue({
      schemaVersion: 2,
      status: 'available',
      defaultProfileId: 'server-default',
      profiles: [serverProfile]
    });
    const { result } = renderHook(() => useInstrumentationPageController(), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.catalogState).toBe('ready'));

    act(() => result.current.setToken('existing-otlp-token'));
    act(() => result.current.openTokenGenerator());
    await act(async () => result.current.generateToken());

    expect(result.current.canGenerateToken).toBe(false);
    expect(result.current.token).toBe('existing-otlp-token');
    expect(result.current.tokenDraft).toBeUndefined();
    expect(tokenApi.generateAccessToken).not.toHaveBeenCalled();
  });

  it('retires an in-flight generation when ADMIN capability is lost and ignores the late receipt', async () => {
    api.loadInstrumentationCatalog.mockResolvedValue(catalog);
    api.loadIntakeProfiles.mockResolvedValue({
      schemaVersion: 2,
      status: 'available',
      defaultProfileId: 'server-default',
      profiles: [serverProfile]
    });
    const receipt = deferred<{ id: 'generated'; token: string }>();
    tokenApi.generateAccessToken.mockReturnValue(receipt.promise);
    const localStorageBefore = storageSnapshot(window.localStorage);
    const sessionStorageBefore = storageSnapshot(window.sessionStorage);
    const locationBefore = window.location.href;
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const { result, rerender } = renderHook(() => useInstrumentationPageController(), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.catalogState).toBe('ready'));

    act(() => result.current.setToken('existing-otlp-token'));
    act(() => result.current.openTokenGenerator());
    act(() => result.current.updateTokenDraft({ name: 'Late receipt', expireSeconds: -1, scope: 'otlp-ingest' }));
    let generation: Promise<void> | undefined;
    act(() => {
      generation = result.current.generateToken();
    });
    auth.roles = ['USER'];
    rerender();

    expect(result.current.canGenerateToken).toBe(false);
    expect(result.current).toMatchObject({
      token: 'existing-otlp-token',
      tokenDraft: undefined,
      tokenGenerating: false,
      tokenError: false
    });
    await act(async () => {
      receipt.resolve({ id: 'generated', token: 'late-generation-secret' });
      await generation;
    });
    expect(result.current).toMatchObject({
      token: 'existing-otlp-token',
      tokenDraft: undefined,
      tokenGenerating: false,
      tokenError: false
    });
    expect(storageSnapshot(window.localStorage)).toEqual(localStorageBefore);
    expect(storageSnapshot(window.sessionStorage)).toEqual(sessionStorageBefore);
    expect(window.location.href).toBe(locationBefore);
    expect(JSON.stringify(log.mock.calls)).not.toContain('late-generation-secret');
    log.mockRestore();
  });

  it('rejects retained ADMIN token commands after generation capability is lost', async () => {
    api.loadInstrumentationCatalog.mockResolvedValue(catalog);
    api.loadIntakeProfiles.mockResolvedValue({
      schemaVersion: 2,
      status: 'available',
      defaultProfileId: 'server-default',
      profiles: [serverProfile]
    });
    const { result, rerender } = renderHook(() => useInstrumentationPageController(), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.catalogState).toBe('ready'));
    const retained = {
      open: result.current.openTokenGenerator,
      update: result.current.updateTokenDraft,
      generate: result.current.generateToken
    };

    auth.roles = ['USER'];
    rerender();
    act(() => retained.open());
    act(() => retained.update({ name: 'Retained ADMIN command', expireSeconds: -1, scope: 'otlp-ingest' }));
    await act(async () => retained.generate());

    expect(result.current).toMatchObject({
      tokenDraft: undefined,
      tokenGenerating: false,
      tokenError: false
    });
    expect(tokenApi.generateAccessToken).not.toHaveBeenCalled();
  });

  it('does not retire an unrelated guide render when token-generation capability is lost', async () => {
    api.loadInstrumentationCatalog.mockResolvedValue(catalog);
    api.loadIntakeProfiles.mockResolvedValue({
      schemaVersion: 2,
      status: 'available',
      defaultProfileId: 'server-default',
      profiles: [serverProfile]
    });
    const guideReceipt = deferred<{ schemaVersion: number; intakeProfile: typeof serverProfile }>();
    api.renderInstrumentationGuide.mockReturnValue(guideReceipt.promise);
    const { result, rerender } = renderHook(() => useInstrumentationPageController(), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.catalogState).toBe('ready'));
    act(() => result.current.chooseSource('quick_start'));
    act(() => result.current.setStage('configure'));
    act(() => result.current.patchService({ name: 'checkout' }));
    let rendering: Promise<void> | undefined;
    act(() => {
      rendering = result.current.renderGuide();
    });

    auth.roles = ['USER'];
    rerender();
    await act(async () => {
      guideReceipt.resolve({ schemaVersion: 2, intakeProfile: serverProfile });
      await rendering;
    });

    expect(result.current.canGenerateToken).toBe(false);
    expect(result.current.guide).toEqual({ schemaVersion: 2, intakeProfile: serverProfile });
    expect(result.current.rendering).toBe(false);
  });

  it.each([
    ['HTTP 403', new ApiMessageError('private denial body', { status: 403 })],
    ['explicit rejection', new ApiMessageError('private rejection body', { code: 20, status: 200 })]
  ])('publishes only fixed local error state for %s', async (_label, rejection) => {
    api.loadInstrumentationCatalog.mockResolvedValue(catalog);
    api.loadIntakeProfiles.mockResolvedValue({
      schemaVersion: 2,
      status: 'available',
      defaultProfileId: 'server-default',
      profiles: [serverProfile]
    });
    tokenApi.generateAccessToken.mockRejectedValue(rejection);
    const localStorageBefore = storageSnapshot(window.localStorage);
    const sessionStorageBefore = storageSnapshot(window.sessionStorage);
    const locationBefore = window.location.href;
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const { result } = renderHook(() => useInstrumentationPageController(), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.catalogState).toBe('ready'));

    act(() => result.current.openTokenGenerator());
    act(() => result.current.updateTokenDraft({ name: 'Rejected', expireSeconds: -1, scope: 'otlp-ingest' }));
    await act(async () => result.current.generateToken());

    expect(result.current).toMatchObject({ token: '', tokenError: true, tokenGenerating: false });
    expect(JSON.stringify(result.current)).not.toContain('private');
    expect(storageSnapshot(window.localStorage)).toEqual(localStorageBefore);
    expect(storageSnapshot(window.sessionStorage)).toEqual(sessionStorageBefore);
    expect(window.location.href).toBe(locationBefore);
    expect(JSON.stringify(log.mock.calls)).not.toContain('private');
    log.mockRestore();
  });

  it('retries an initially failed catalog without refetching ready profiles', async () => {
    api.loadInstrumentationCatalog.mockRejectedValueOnce(new Error('catalog metadata unavailable'));
    api.loadIntakeProfiles.mockResolvedValue({
      schemaVersion: 2,
      status: 'available',
      defaultProfileId: 'server-default',
      profiles: [serverProfile]
    });
    const catalogReceipt = deferred<typeof catalog>();
    api.loadInstrumentationCatalog.mockReturnValueOnce(catalogReceipt.promise);
    const { result } = renderHook(() => useInstrumentationPageController(), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.catalogState).toBe('error'));
    await waitFor(() => expect(result.current.profilesState).toBe('ready'));

    let retry: Promise<void> | undefined;
    act(() => {
      retry = result.current.retryInitialization();
    });
    await waitFor(() => expect(result.current.catalogState).toBe('retrying'));
    expect(api.loadInstrumentationCatalog).toHaveBeenCalledTimes(2);
    expect(api.loadIntakeProfiles).toHaveBeenCalledOnce();

    await act(async () => {
      catalogReceipt.resolve(catalog);
      await retry;
    });
    expect(result.current.catalogState).toBe('ready');
    expect(result.current.profilesState).toBe('ready');
  });

  it('keeps the source directory usable but blocks Configure until failed profiles recover', async () => {
    api.loadInstrumentationCatalog.mockResolvedValue(catalog);
    api.loadIntakeProfiles.mockRejectedValueOnce(new Error('profile metadata unavailable'));
    const profilesReceipt = deferred<{
      schemaVersion: 2;
      status: 'available';
      defaultProfileId: string;
      profiles: (typeof serverProfile)[];
    }>();
    api.loadIntakeProfiles.mockReturnValueOnce(profilesReceipt.promise);
    const { result } = renderHook(() => useInstrumentationPageController(), { wrapper: createWrapper() });
    await waitFor(() => expect(result.current.catalogState).toBe('ready'));
    await waitFor(() => expect(result.current.profilesState).toBe('error'));

    act(() => result.current.chooseSource('quick_start'));
    expect(result.current.draft.recipeId).toBe('telemetrygen');
    expect(result.current.canContinueSource).toBe(false);

    let retry: Promise<void> | undefined;
    act(() => {
      retry = result.current.retryInitialization();
    });
    await waitFor(() => expect(result.current.profilesState).toBe('retrying'));
    expect(result.current.initializationRetrying).toBe(true);
    expect(api.loadInstrumentationCatalog).toHaveBeenCalledOnce();
    expect(api.loadIntakeProfiles).toHaveBeenCalledTimes(2);

    await act(async () => {
      profilesReceipt.resolve({
        schemaVersion: 2,
        status: 'available',
        defaultProfileId: 'server-default',
        profiles: [serverProfile]
      });
      await retry;
    });
    expect(result.current.profilesState).toBe('ready');
    expect(result.current.canContinueSource).toBe(true);
  });

  it('retries only stale metadata once without retiring Configure state or in-memory secrets', async () => {
    api.loadInstrumentationCatalog.mockResolvedValue(catalog);
    api.loadIntakeProfiles.mockResolvedValueOnce({
      schemaVersion: 2,
      status: 'available',
      defaultProfileId: 'server-default',
      profiles: [serverProfile]
    });
    api.renderInstrumentationGuide.mockResolvedValue({ schemaVersion: 2, intakeProfile: serverProfile });
    const harness = createHarness();
    const { result } = renderHook(() => useInstrumentationPageController(), { wrapper: harness.wrapper });
    await waitFor(() => expect(result.current.profilesState).toBe('ready'));
    act(() => result.current.chooseSource('quick_start'));
    act(() => result.current.setStage('configure'));
    act(() => result.current.patchService({ name: 'checkout' }));
    act(() => result.current.setToken('valid-token-123'));
    await act(async () => result.current.renderGuide());

    api.loadIntakeProfiles.mockRejectedValueOnce(new Error('profile metadata unavailable'));
    await act(async () => {
      await harness.client.refetchQueries({ queryKey: ['instrumentation', 'intake-profiles'] });
    });
    await waitFor(() => expect(result.current.profilesState).toBe('stale'));
    expect(result.current.canContinueSource).toBe(true);
    const retained = {
      draft: result.current.draft,
      guide: result.current.guide,
      stage: result.current.stage,
      token: result.current.token
    };

    const profilesReceipt = deferred<{
      schemaVersion: 2;
      status: 'available';
      defaultProfileId: string;
      profiles: (typeof serverProfile)[];
    }>();
    api.loadIntakeProfiles.mockReturnValueOnce(profilesReceipt.promise);
    let first: Promise<void> | undefined;
    let second: Promise<void> | undefined;
    act(() => {
      first = result.current.retryInitialization();
      second = result.current.retryInitialization();
    });
    await waitFor(() => expect(result.current.initializationRetrying).toBe(true));
    expect(api.loadInstrumentationCatalog).toHaveBeenCalledOnce();
    expect(api.loadIntakeProfiles).toHaveBeenCalledTimes(3);
    expect({
      draft: result.current.draft,
      guide: result.current.guide,
      stage: result.current.stage,
      token: result.current.token
    }).toEqual(retained);

    await act(async () => {
      profilesReceipt.resolve({
        schemaVersion: 2,
        status: 'available',
        defaultProfileId: 'server-default',
        profiles: [serverProfile]
      });
      await Promise.all([first, second]);
    });
    expect(result.current.profilesState).toBe('ready');
    expect(result.current.initializationRetrying).toBe(false);
    expect({
      draft: result.current.draft,
      guide: result.current.guide,
      stage: result.current.stage,
      token: result.current.token
    }).toEqual(retained);
  });

  it('discards an in-flight token after session-loss unmount without persistence or URL leakage', async () => {
    api.loadInstrumentationCatalog.mockResolvedValue(catalog);
    api.loadIntakeProfiles.mockResolvedValue({
      schemaVersion: 2,
      status: 'available',
      defaultProfileId: 'server-default',
      profiles: [serverProfile]
    });
    let resolveToken: ((value: { id: string; token: string }) => void) | undefined;
    tokenApi.generateAccessToken.mockReturnValue(
      new Promise(resolve => {
        resolveToken = resolve;
      })
    );
    const localStorageBefore = storageSnapshot(window.localStorage);
    const sessionStorageBefore = storageSnapshot(window.sessionStorage);
    const locationBefore = window.location.href;
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const harness = createHarness();
    const { result, unmount } = renderHook(() => useInstrumentationPageController(), { wrapper: harness.wrapper });
    await waitFor(() => expect(result.current.catalogState).toBe('ready'));

    act(() => result.current.openTokenGenerator());
    act(() =>
      result.current.updateTokenDraft({ name: 'Session scoped', expireSeconds: 2_592_000, scope: 'otlp-ingest' })
    );
    let generation: Promise<void> | undefined;
    act(() => {
      generation = result.current.generateToken();
    });
    unmount();
    await act(async () => {
      resolveToken?.({ id: 'generated', token: 'hb_session_loss_secret' });
      await generation;
    });

    expect(storageSnapshot(window.localStorage)).toEqual(localStorageBefore);
    expect(storageSnapshot(window.sessionStorage)).toEqual(sessionStorageBefore);
    expect(window.location.href).toBe(locationBefore);
    expect(JSON.stringify(harness.client.getQueryCache().getAll())).not.toContain('hb_session_loss_secret');
    expect(JSON.stringify(log.mock.calls)).not.toContain('hb_session_loss_secret');
    log.mockRestore();
  });
});

function detectionReceipt(
  startedAt: number,
  decision: 'continue_polling' | 'manual_retry' | 'complete',
  detectedAt = startedAt
) {
  const windowEndAt = startedAt + 120_000;
  return {
    context: { startedAt, windowEndAt },
    detectedAt,
    polling: { decision, deadlineAt: windowEndAt, ...(decision === 'continue_polling' ? { pollAfterMs: 3000 } : {}) }
  };
}

function createWrapper() {
  return createHarness().wrapper;
}

function createHarness() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = function Wrapper({ children }: PropsWithChildren) {
    return (
      <QueryClientProvider client={client}>
        <MemoryRouter>{children}</MemoryRouter>
      </QueryClientProvider>
    );
  };
  return { client, wrapper };
}

function storageSnapshot(storage: Storage) {
  return Array.from({ length: storage.length }, (_, index) => storage.key(index))
    .filter((key): key is string => Boolean(key))
    .sort()
    .map(key => [key, storage.getItem(key)]);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => {
    resolve = done;
  });
  return { promise, resolve };
}

const serverProfile = {
  id: 'server-default',
  kind: 'server',
  availability: 'available',
  gateway: 'server',
  supportedTransports: ['http_protobuf'],
  endpoints: { http_protobuf: { url: 'https://example.test/otlp', security: 'tls' as const } },
  authentication: 'bearer_token' as const,
  authorizationHeader: 'Authorization' as const
};
const noneProfile = {
  id: 'external-local',
  kind: 'external_otel_collector' as const,
  availability: 'available' as const,
  gateway: 'external' as const,
  supportedTransports: ['http_protobuf' as const],
  endpoints: { http_protobuf: { url: 'http://otel.example.test:4318', security: 'plaintext' as const } },
  authentication: 'none' as const,
  authorizationHeader: null
};
const groups = [
  { id: 'quick_start', labelKey: 'instrumentation.v2.directory.group.quick_start' },
  { id: 'applications', labelKey: 'instrumentation.v2.directory.group.applications' }
] as const;
const sources = [
  {
    id: 'quick_start',
    labelKey: 'instrumentation.v2.directory.source.quick_start',
    descriptionKey: 'instrumentation.v2.directory.source.quick_start_description',
    iconKey: 'quick-start',
    groupIds: ['quick_start'],
    support: 'supported',
    sourceKind: 'quick_start',
    recipeIds: ['telemetrygen'],
    signals: { metrics: 'supported', logs: 'supported', traces: 'supported' }
  },
  {
    id: 'java',
    labelKey: 'instrumentation.v2.directory.source.java',
    descriptionKey: 'instrumentation.v2.directory.source.java_description',
    iconKey: 'java',
    groupIds: ['applications'],
    support: 'supported',
    sourceKind: 'application',
    recipeIds: ['java_spring', 'java_jar'],
    signals: { metrics: 'supported', logs: 'supported', traces: 'supported' }
  },
  {
    id: 'nodejs',
    labelKey: 'instrumentation.v2.directory.source.nodejs',
    descriptionKey: 'instrumentation.v2.directory.source.nodejs_description',
    iconKey: 'nodejs',
    groupIds: ['applications'],
    support: 'supported',
    sourceKind: 'application',
    recipeIds: ['node_express'],
    signals: { metrics: 'supported', logs: 'supported', traces: 'supported' }
  }
] as const;
const recipe = (id: string, language: string, framework: string) => ({
  id,
  kind: 'application' as const,
  labelKey: `instrumentation.v2.recipe.${id}`,
  preview: false,
  language,
  framework,
  method: 'zero_code',
  environments: ['docker'],
  platforms: ['linux_amd64'],
  signals: { metrics: 'supported' as const, logs: 'supported' as const, traces: 'supported' as const },
  components: [],
  blocksPreview: ['environment' as const]
});
const quickRecipe = {
  ...recipe('telemetrygen', 'shell', 'telemetrygen'),
  kind: 'quick_start' as const
};
const catalog = {
  schemaVersion: 2,
  groups,
  sources,
  recipes: [
    quickRecipe,
    recipe('java_spring', 'java', 'spring_boot'),
    recipe('java_jar', 'java', 'java_jar'),
    recipe('node_express', 'nodejs', 'express')
  ]
};

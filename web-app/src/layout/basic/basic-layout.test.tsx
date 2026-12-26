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

import { Refine } from '@refinedev/core';
import routerProvider from '@refinedev/react-router';
import { act, cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';

import { AppProviders } from '@/app/providers';
import { refineResources, shellAccessControlProvider } from '@/app/refine/refine-resource-registry';
import { SessionContext } from '@/core/auth/session-context';
import { SessionIdentityProvider } from '@/core/auth/session-identity-provider';
import { initializeI18n, loadLocale } from '@/core/i18n/i18n';
import { BasicLayout } from './basic-layout';

vi.mock('@/features/runtime-status', () => ({
  useRuntimeStatusController: () => ({
    state: 'ready',
    snapshot: {
      observedAt: '2026-07-22T01:02:03Z',
      server: { status: 'available', errorCode: null },
      storage: { kind: 'greptime', status: 'degraded', errorCode: 'storage_query_failed' },
      collectors: {
        status: 'available',
        total: 3,
        online: 3,
        runtimeHealthy: 1,
        lastReportedAt: '2026-07-22T01:02:00Z',
        errorCode: null
      }
    }
  })
}));

describe('BasicLayout shell', () => {
  beforeAll(async () => {
    await initializeI18n();
    await loadLocale('en-US');
  });

  afterEach(() => {
    cleanup();
    localStorage.removeItem('hertzbeat.navigation.collapsed');
    vi.unstubAllGlobals();
  });

  it('renders the official logo as one constrained accessible brand identity', () => {
    renderLayout();

    const logo = screen.getByRole('img', { name: 'HertzBeat' });
    expect(logo).toHaveAttribute('src', '/assets/hertzbeat-brand-white.svg');
    expect(logo).toHaveAttribute('width', '144');
    expect(logo).toHaveAttribute('height', '36');
    expect(screen.getAllByRole('img', { name: 'HertzBeat' })).toHaveLength(1);
  });

  it('renders authoritative runtime status without a global time claim the route API cannot honor', () => {
    renderLayout('/monitors/7');

    expect(screen.getByTestId('shell-status-server')).toHaveTextContent('Available');
    expect(screen.getByTestId('shell-status-greptime')).toHaveTextContent('Needs attention');
    expect(screen.getByTestId('shell-status-greptime')).toHaveAttribute(
      'aria-label',
      expect.stringContaining('Storage query failed')
    );
    expect(screen.getByTestId('shell-status-collector')).toHaveTextContent('Available');
    expect(screen.queryByTestId('shell-time-policy')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Refresh active data' })).not.toBeInTheDocument();
  });

  it('does not render fake shared time or refresh ownership for settings routes', () => {
    renderLayout('/settings/notifications/templates');

    expect(screen.queryByTestId('shell-time-policy')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Refresh active data' })).not.toBeInTheDocument();
  });

  it('does not claim instrumentation timestamps or refresh ownership in the shell', () => {
    renderLayout('/observability/integration?instrumentationStage=5');

    expect(screen.queryByTestId('shell-time-policy')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Refresh active data' })).not.toBeInTheDocument();
  });

  it.each(['/dashboard', '/monitors'])('does not claim refresh ownership for the active %s route', path => {
    renderLayout(path);

    expect(screen.queryByTestId('shell-time-policy')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Refresh active data' })).not.toBeInTheDocument();
  });

  it('does not publish a global refresh control for monitor detail', () => {
    renderLayout('/monitors/7');

    expect(screen.queryByTestId('shell-time-policy')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Refresh active data' })).not.toBeInTheDocument();
  });

  it.each(['/monitors/new', '/monitors/7/edit'])('does not apply monitor detail global time to %s', path => {
    renderLayout(path);

    expect(screen.queryByTestId('shell-time-policy')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Refresh active data' })).not.toBeInTheDocument();
  });

  it('selects the longest Refine route and exposes the collapsed navigation state', () => {
    renderLayout('/settings/notifications/templates');

    const activeLink = screen.getByRole('link', { name: 'Templates' });
    expect(activeLink).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Receivers' })).not.toHaveAttribute('aria-current');
    expect(screen.getByTestId('shell-navigation')).toHaveAttribute('data-collapsed', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Collapse navigation' }));
    expect(screen.getByTestId('shell-navigation')).toHaveAttribute('data-collapsed', 'true');
  });

  it.each(['/dashboard', '/monitors', '/observability/integration', '/settings/notifications/templates'])(
    'starts with the existing collapsed navigation on narrow %s',
    path => {
      vi.stubGlobal('matchMedia', controlledShellViewport(390).matchMedia);
      renderLayout(path);
      expect(screen.getByTestId('shell-navigation')).toHaveAttribute('data-collapsed', 'true');
      expect(screen.queryByRole('button', { name: 'Expand navigation' })).not.toBeInTheDocument();
    }
  );

  it('surfaces the worst runtime state on narrow screens and keeps all three diagnostics accessible', async () => {
    const viewport = controlledShellViewport(390);
    vi.stubGlobal('matchMedia', viewport.matchMedia);
    renderLayout('/monitors/7');
    const trigger = screen.getByRole('button', { name: 'Runtime status: Needs attention' });
    expect(trigger).toHaveTextContent('Needs attention');
    expect(trigger).toHaveAttribute('data-status', 'degraded');
    expect(screen.queryByTestId('shell-status-greptime')).not.toBeInTheDocument();
    fireEvent.click(trigger);
    const status = await screen.findByRole('dialog', { name: 'Runtime status' });
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(within(status).getByRole('group', { name: 'Server status details' })).toHaveTextContent('Available');
    const storage = within(status).getByRole('group', { name: 'GreptimeDB status details' });
    expect(storage).toHaveTextContent('Needs attention');
    expect(storage).toHaveTextContent('Storage query failed');
    expect(within(storage).getByRole('link')).toHaveAttribute('href', '/settings/deployment');
    expect(within(status).getByRole('group', { name: 'Collector status details' })).toHaveTextContent(
      'Collectors online: 3/3'
    );
    act(() => viewport.setWidth(1180));
    expect(screen.getByTestId('shell-navigation')).toHaveAttribute('data-collapsed', 'false');
    expect(status).toBeInTheDocument();
    act(() => viewport.setWidth(1181));
    expect(screen.queryByRole('dialog', { name: 'Runtime status' })).not.toBeInTheDocument();
    expect(screen.getByTestId('shell-status-greptime')).toHaveTextContent('Needs attention');
  });

  it('remembers the desktop navigation choice across remounts without recording a narrow viewport', () => {
    const viewport = controlledShellViewport(1331);
    vi.stubGlobal('matchMedia', viewport.matchMedia);
    renderLayout('/dashboard');
    fireEvent.click(screen.getByRole('button', { name: 'Collapse navigation' }));
    cleanup();
    renderLayout('/monitors');
    fireEvent.click(screen.getByRole('button', { name: 'Expand navigation' }));
    act(() => viewport.setWidth(390));
    expect(screen.getByTestId('shell-navigation')).toHaveAttribute('data-collapsed', 'true');
    cleanup();
    viewport.setWidth(1331);
    renderLayout('/dashboard');
    expect(screen.getByTestId('shell-navigation')).toHaveAttribute('data-collapsed', 'false');
  });

  it('opens a labelled mobile menu, closes on Escape and follows a permitted route', async () => {
    const viewport = controlledShellViewport(390);
    vi.stubGlobal('matchMedia', viewport.matchMedia);
    renderLayout('/explore?signal=metrics');
    const trigger = screen.getByRole('button', { name: 'Primary navigation' });
    trigger.focus();
    fireEvent.click(trigger);
    let menu = await screen.findByRole('dialog', { name: 'Primary navigation' });
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    const metrics = within(menu).getByRole('link', { name: 'Metrics' });
    expect(metrics).toHaveAttribute('aria-current', 'page');
    metrics.focus();
    fireEvent.keyDown(metrics, { key: 'Escape', keyCode: 27 });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
    fireEvent.click(trigger);
    menu = await screen.findByRole('dialog', { name: 'Primary navigation' });
    const logs = within(menu).getByRole('link', { name: 'Logs' });
    await waitFor(() => expect(logs).not.toHaveAttribute('aria-disabled'));
    fireEvent.click(logs);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(trigger);
    expect(await screen.findByRole('dialog', { name: 'Primary navigation' })).toBeVisible();
    act(() => viewport.setWidth(1331));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('shell-navigation')).toHaveAttribute('data-collapsed', 'false');
  });

  it('keeps narrow navigation collapsed across routes without overwriting desktop manual state', () => {
    const viewport = controlledShellViewport(390);
    vi.stubGlobal('matchMedia', viewport.matchMedia);
    renderLayout('/explore', <RouteLinks />);

    expect(screen.getByTestId('shell-navigation')).toHaveAttribute('data-collapsed', 'true');
    expect(screen.queryByRole('button', { name: 'Expand navigation' })).not.toBeInTheDocument();
    act(() => viewport.setWidth(1331));
    expect(screen.getByTestId('shell-navigation')).toHaveAttribute('data-collapsed', 'false');
    expect(screen.getByRole('button', { name: 'Collapse navigation' })).toBeInTheDocument();
    act(() => viewport.setWidth(390));
    fireEvent.click(screen.getByRole('link', { name: 'Leave Explore test route' }));
    expect(screen.getByTestId('shell-navigation')).toHaveAttribute('data-collapsed', 'true');
    act(() => viewport.setWidth(1331));
    expect(screen.getByTestId('shell-navigation')).toHaveAttribute('data-collapsed', 'false');

    fireEvent.click(screen.getByRole('button', { name: 'Collapse navigation' }));
    fireEvent.click(screen.getByRole('link', { name: 'Open Explore test route' }));
    act(() => viewport.setWidth(1331));
    fireEvent.click(screen.getByRole('link', { name: 'Leave Explore test route' }));
    expect(screen.getByTestId('shell-navigation')).toHaveAttribute('data-collapsed', 'true');
  });
});

function RouteLinks() {
  return (
    <>
      <Link to="/explore">Open Explore test route</Link>
      <Link to="/alerts">Leave Explore test route</Link>
    </>
  );
}

function controlledShellViewport(initialWidth: number) {
  let width = initialWidth;
  const queries = new Map<string, MediaQueryList>();
  function matches(media: string) {
    const limit = /^\(max-width:\s*(\d+)px\)$/.exec(media);
    return limit !== null && width <= Number(limit[1]);
  }
  return {
    matchMedia: vi.fn((media: string) => {
      const existing = queries.get(media);
      if (existing) return existing;
      const query = Object.assign(new EventTarget(), {
        media,
        matches: matches(media),
        onchange: null,
        addListener: () => undefined,
        removeListener: () => undefined
      });
      queries.set(media, query);
      return query;
    }),
    setWidth(value: number) {
      width = value;
      queries.forEach((query, media) => {
        const next = matches(media);
        if (next === query.matches) return;
        Object.assign(query, { matches: next });
        query.dispatchEvent(Object.assign(new Event('change'), { matches: next, media }));
      });
    }
  };
}

function renderLayout(path = '/alerts', routeElement: React.ReactNode = <div>Route content</div>) {
  return render(
    <AppProviders>
      <MemoryRouter initialEntries={[path]}>
        <Refine
          accessControlProvider={shellAccessControlProvider}
          resources={refineResources}
          routerProvider={routerProvider}
          options={{ disableTelemetry: true }}
        >
          <SessionIdentityProvider replaceIdentity={() => undefined}>
            <SessionContext.Provider
              value={{
                loading: false,
                retry: () => undefined,
                session: {
                  authenticated: true,
                  username: 'operator',
                  roles: ['ADMIN'],
                  workspaceId: 'default',
                  expiresAt: null
                }
              }}
            >
              <Routes>
                <Route element={<BasicLayout />}>
                  <Route path="/dashboard" element={routeElement} />
                  <Route path="/monitors" element={routeElement} />
                  <Route path="/monitors/new" element={routeElement} />
                  <Route path="/monitors/:monitorId" element={routeElement} />
                  <Route path="/monitors/:monitorId/edit" element={routeElement} />
                  <Route path="/alerts" element={routeElement} />
                  <Route path="/explore" element={routeElement} />
                  <Route path="/observability/integration" element={routeElement} />
                  <Route path="/settings/notifications/templates" element={routeElement} />
                </Route>
              </Routes>
            </SessionContext.Provider>
          </SessionIdentityProvider>
        </Refine>
      </MemoryRouter>
    </AppProviders>
  );
}

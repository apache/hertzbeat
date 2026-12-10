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
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import type { ReactNode } from 'react';
import { createMemoryRouter, Link, RouterProvider } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SessionContext } from '@/core/auth/session-context';
import { i18n, initializeI18n, loadLocale } from '@/core/i18n/i18n';
import { appRoutes } from './app-routes';
import { getAppRoute } from './route-registry';
const probes = vi.hoisted(() => ({ loader: vi.fn(), api: vi.fn() }));
vi.mock('@/features/browser-domain-policy', async () => {
  const React = await import('react');
  probes.loader();
  return {
    BrowserDomainPolicyPage: () => {
      React.useEffect(() => {
        probes.api();
      }, []);
      return React.createElement('div', { 'data-testid': 'domain-policy-page' });
    }
  };
});
vi.mock('@/features/setup/route/setup-route-runtime', () => ({
  SetupRouteRuntime: ({ product }: { product: ReactNode }) => product
}));
vi.mock('./refine/refine-runtime', async () => ({ RefineRuntime: (await import('react-router-dom')).Outlet }));
vi.mock('@/core/auth/auth-gate', async () => ({ AuthGate: (await import('react-router-dom')).Outlet }));
vi.mock('@/layout/basic/basic-layout', async () => ({ BasicLayout: (await import('react-router-dom')).Outlet }));
beforeEach(async () => {
  await initializeI18n();
  await loadLocale('en-US');
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
function mount(role: string, entry = getAppRoute('browser-domain-policies').path) {
  const router = createMemoryRouter(
    [
      ...appRoutes,
      {
        path: '/domain-policy-link-proof',
        element: <Link to={getAppRoute('browser-domain-policies').path}>Open rules</Link>
      }
    ],
    { initialEntries: [entry] }
  );
  return render(
    <I18nextProvider i18n={i18n}>
      <SessionContext.Provider
        value={{
          loading: false,
          retry: vi.fn(),
          session: {
            authenticated: true,
            username: 'synthetic-user',
            workspaceId: 'synthetic-workspace',
            roles: [role],
            expiresAt: null
          }
        }}
      >
        <RouterProvider router={router} />
      </SessionContext.Provider>
    </I18nextProvider>
  );
}
it.each(['USER', 'GUEST'])('does not mount the policy feature or call its API on direct entry as %s', async role => {
  mount(role);
  expect(await screen.findByText(i18n.t('common.permission.additionalRequiredTitle'))).toBeInTheDocument();
  expect(probes.loader).not.toHaveBeenCalled();
  expect(probes.api).not.toHaveBeenCalled();
});
it('uses the existing workbench technical admission for every rules action', async () => {
  expect(getAppRoute('browser-domain-policies').resource?.requiredRoles).toEqual(
    getAppRoute('browser-sessions').resource?.requiredRoles
  );
  mount('ADMIN');
  expect(await screen.findByTestId('domain-policy-page')).toBeInTheDocument();
  await waitFor(() => expect(probes.api).toHaveBeenCalledOnce());
});
it('uses the same guarded route for in-app navigation', async () => {
  mount('ADMIN', '/domain-policy-link-proof');
  fireEvent.click(screen.getByRole('link', { name: 'Open rules' }));
  expect(await screen.findByTestId('domain-policy-page')).toBeInTheDocument();
  await waitFor(() => expect(probes.api).toHaveBeenCalledOnce());
});

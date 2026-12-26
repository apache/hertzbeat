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

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { Link, MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SessionContext } from '@/core/auth/session-context';
import { i18n, initializeI18n, loadLocale } from '@/core/i18n/i18n';
import { archiveSearchPath } from '@/shared/settings/settings-routes';
import { estimateArchive, listArchiveResults } from '../api/archive-history-api';
import { loadArchivePolicy } from '../api/log-archive-api';
import { LogArchivesPage } from './log-archives-page';

vi.mock('../api/archive-history-api', () => ({ estimateArchive: vi.fn(), listArchiveResults: vi.fn() }));
vi.mock('../api/log-archive-api', () => ({ loadArchivePolicy: vi.fn() }));

const first = { start: '1735689600000', end: '1735693200000' };
const next = { start: first.end, end: '1735696800000' };

function mount(roles = ['ADMIN']) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  const tree = (workspaceId: string) => (
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={client}>
        <SessionContext.Provider
          value={{
            loading: false,
            retry: vi.fn(),
            session: {
              authenticated: true,
              username: 'operator',
              roles,
              workspaceId,
              expiresAt: null
            }
          }}
        >
          <MemoryRouter initialEntries={[archiveSearchPath(first)]}>
            <Link to={archiveSearchPath(next)}>Next window</Link>
            <LogArchivesPage />
          </MemoryRouter>
        </SessionContext.Provider>
      </QueryClientProvider>
    </I18nextProvider>
  );
  const mounted = render(tree('blue'));
  return (space: string) => mounted.rerender(tree(space));
}
describe('archive search boundaries', () => {
  beforeAll(async () => {
    await initializeI18n();
    await loadLocale('en-US');
  });
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(loadArchivePolicy).mockImplementation(workspace =>
      Promise.resolve({
        workspace,
        destination: 'archive',
        policy: { revision: 1, rules: [{ name: 'errors', query: '*' }], deliveries: {} }
      })
    );
    vi.mocked(listArchiveResults).mockImplementation(workspace =>
      Promise.resolve({ workspace, items: [], more: false })
    );
    vi.mocked(estimateArchive).mockResolvedValue({ objects: 3, compressedBytes: 2048 });
  });
  afterEach(cleanup);
  it('reads a direct window and drops both the previous draft and scan when following a new window', async () => {
    mount();
    const filter = await screen.findByLabelText('Inclusion query');
    fireEvent.change(filter, { target: { value: 'status:error' } });
    fireEvent.click(screen.getByRole('button', { name: 'Estimate scan' }));
    await screen.findByRole('button', { name: 'Search archive' });
    expect(estimateArchive).toHaveBeenCalledWith({
      start: Number(first.start),
      end: Number(first.end),
      archive: 'errors',
      query: 'status:error'
    });
    fireEvent.click(screen.getByRole('link', { name: 'Next window' }));
    expect(screen.queryByRole('button', { name: 'Search archive' })).toBeNull();
    expect(screen.getByLabelText('Inclusion query')).toHaveValue('*');
    fireEvent.click(screen.getByRole('button', { name: 'Estimate scan' }));
    await screen.findByRole('button', { name: 'Search archive' });
    expect(estimateArchive).toHaveBeenLastCalledWith({
      start: Number(next.start),
      end: Number(next.end),
      archive: 'errors',
      query: '*'
    });
  });
  it('does not retain another workspace’s query or estimate', async () => {
    const switchTo = mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Estimate scan' }));
    await screen.findByRole('button', { name: 'Search archive' });
    switchTo('red');
    expect(screen.queryByRole('button', { name: 'Search archive' })).toBeNull();
    await screen.findByLabelText('Inclusion query');
    expect(loadArchivePolicy).toHaveBeenLastCalledWith('red', expect.anything());
  });
  it('does not fetch a policy or archive list for a non-administrator', () => {
    mount(['USER']);
    expect(loadArchivePolicy).not.toHaveBeenCalled();
    expect(listArchiveResults).not.toHaveBeenCalled();
  });
});

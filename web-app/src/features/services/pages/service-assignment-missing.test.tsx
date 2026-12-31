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
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ServiceAssignmentAction } from './service-assignment';

const saveAssignment = vi.hoisted(() => vi.fn());
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/core/auth/session-context', () => ({
  useSession: () => ({ session: { workspaceId: 'shop', username: 'owner', roles: ['ADMIN'] } })
}));
vi.mock('@/core/http/api-message', async original => ({
  ...(await original<typeof import('@/core/http/api-message')>()),
  apiMessageGet: vi.fn().mockResolvedValue({ mode: 'missing', revision: 7, entityId: null }),
  apiMessagePut: saveAssignment
}));
vi.mock('@/features/entity/queries', async original => ({
  ...(await original<typeof import('@/features/entity/queries')>()),
  useCatalogServiceOptions: () => ({ options: [] })
}));

afterEach(cleanup);

it('explains a deleted target and requires an explicit reviewed choice before restoring automatic matching', async () => {
  const client = new QueryClient();
  const scope = { serviceName: 'checkout', serviceNamespace: 'shop', start: 1000, end: 61000 };
  saveAssignment.mockResolvedValue({ mode: 'automatic', revision: 8, entityId: null });
  render(
    <QueryClientProvider client={client}>
      <ServiceAssignmentAction scope={scope} />
    </QueryClientProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: 'serviceAssignment.action' }));
  const dialog = within(screen.getByRole('dialog'));
  expect(await dialog.findByText('serviceAssignment.missing')).toBeInTheDocument();
  const confirm = dialog.getByRole('button', { name: 'common.confirm' });
  expect(confirm).toBeDisabled();
  expect(saveAssignment).not.toHaveBeenCalled();
  fireEvent.mouseDown(dialog.getByRole('combobox'));
  fireEvent.click(await screen.findByText('serviceAssignment.automatic'));
  expect(confirm).toBeEnabled();
  fireEvent.click(confirm);
  await waitFor(() =>
    expect(saveAssignment).toHaveBeenCalledWith('/api/entities/services/observations/assignment', {
      ...scope,
      mode: 'automatic',
      entityId: null,
      revision: 7
    })
  );
});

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
import { App } from 'antd';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  loadDependencyDecisions: vi.fn(),
  loadEntities: vi.fn(),
  saveDependencyDecision: vi.fn()
}));
vi.mock('../api/service-dependency-api', async importOriginal => ({
  ...(await importOriginal<typeof import('../api/service-dependency-api')>()),
  loadDependencyDecisions: api.loadDependencyDecisions,
  saveDependencyDecision: api.saveDependencyDecision
}));
vi.mock('../api/entity-api', async importOriginal => ({
  ...(await importOriginal<typeof import('../api/entity-api')>()),
  loadEntities: api.loadEntities
}));
vi.mock('../controller/use-service-dependency-decisions', async importOriginal => ({
  ...(await importOriginal<typeof import('../controller/use-service-dependency-decisions')>()),
  useDependencyOperator: () => 'workspace-a:admin'
}));

import { ApiMessageError } from '@/core/http/api-message';
import { i18n, initializeI18n, loadLocale } from '@/core/i18n/i18n';
import type { DependencyDecisionRow } from '../model/service-dependency';
import type { ServiceDependencyProps } from '../model/service-dependency';
import { ServiceDependencyAction } from './service-dependency-action';

const props: ServiceDependencyProps = {
  scope: { serviceName: 'checkout', serviceNamespace: 'payments', environment: 'prod' },
  sourceEntityId: 7,
  edge: {
    id: 'trace-call:checkout:redis',
    peer: 'redis',
    start: 1_700_000_000_000,
    end: 1_700_000_360_000
  }
};

const retargetDecision: DependencyDecisionRow = {
  id: 11,
  edgeId: props.edge!.id,
  mode: 'retarget',
  peerName: 'redis',
  targetEntityId: 42,
  targetName: 'cache',
  revision: 3
};

const servicePage = {
  content: [
    {
      id: 42,
      type: 'service',
      name: 'cache',
      displayName: 'Cache',
      namespace: 'payments'
    }
  ],
  totalElements: 1,
  totalPages: 1,
  number: 0,
  size: 50
};

describe('ServiceDependencyAction', () => {
  beforeAll(async () => {
    await initializeI18n();
    await loadLocale('en-US');
  });

  beforeEach(() => {
    vi.clearAllMocks();
    api.loadDependencyDecisions.mockResolvedValue([retargetDecision]);
    api.loadEntities.mockResolvedValue(servicePage);
    api.saveDependencyDecision.mockResolvedValue(retargetDecision);
  });

  afterEach(cleanup);

  it('shows the declaring service and target when the peer label repeats the target', async () => {
    api.loadDependencyDecisions.mockResolvedValue([
      { id: 14, mode: 'declare', peerName: 'cache', targetName: 'cache', targetEntityId: 42, revision: 0 }
    ]);
    renderAction({ scope: props.scope, sourceEntityId: 7 });
    fireEvent.click(screen.getByRole('button', { name: i18n.t('catalogDependency.manage') }));
    await screen.findByRole('button', { name: i18n.t('catalogDependency.remove') });
    expect(screen.getByText(/checkout → cache/)).toBeInTheDocument();
  });

  it('requires a new target when adding another manual dependency', async () => {
    api.loadDependencyDecisions.mockResolvedValue([{ id: 11, mode: 'declare', targetEntityId: 42, revision: 0 }]);
    renderAction({ scope: props.scope, sourceEntityId: 7 });
    fireEvent.click(screen.getByRole('button', { name: i18n.t('catalogDependency.manage') }));
    await screen.findByRole('button', { name: i18n.t('catalogDependency.remove') });
    const add = screen.getByRole('button', { name: i18n.t('catalogDependency.add') });
    expect(add).toBeDisabled();
    fireEvent.mouseDown(screen.getByRole('combobox', { name: i18n.t('serviceAssignment.target') }));
    fireEvent.click(await screen.findByText('payments / Cache'));
    fireEvent.click(add);
    await waitFor(() =>
      expect(api.saveDependencyDecision).toHaveBeenCalledWith(props.scope, {
        mode: 'declare',
        sourceEntityId: 7,
        targetEntityId: 42
      })
    );
  });

  it('starts correction from the saved retarget decision', async () => {
    renderAction();
    fireEvent.click(screen.getByRole('button', { name: i18n.t('catalogDependency.correct') }));
    const confirm = await screen.findByRole('button', { name: i18n.t('common.confirm') });
    await waitFor(() => expect(confirm).toBeEnabled());
    fireEvent.click(confirm);

    await waitFor(() =>
      expect(api.saveDependencyDecision).toHaveBeenCalledWith(props.scope, {
        mode: 'retarget',
        edgeId: props.edge!.id,
        start: props.edge!.start,
        end: props.edge!.end,
        revision: retargetDecision.revision,
        targetEntityId: retargetDecision.targetEntityId
      })
    );
  });

  it('refreshes the target catalog when that query, rather than the decision query, failed', async () => {
    api.loadEntities.mockRejectedValueOnce(new Error('catalog unavailable')).mockResolvedValue(servicePage);
    renderAction();
    fireEvent.click(screen.getByRole('button', { name: i18n.t('catalogDependency.correct') }));
    await screen.findByText(i18n.t('catalogDependency.failed'));
    await waitFor(() => expect(api.loadEntities).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: i18n.t('common.refresh') }));
    await waitFor(() => expect(api.loadEntities).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText(i18n.t('catalogDependency.failed'))).not.toBeInTheDocument());
  });

  it('re-reads a conflicting decision and requires another explicit confirmation', async () => {
    const latest = { ...retargetDecision, revision: 4 };
    api.loadDependencyDecisions.mockResolvedValueOnce([retargetDecision]).mockResolvedValueOnce([latest]);
    api.saveDependencyDecision
      .mockRejectedValueOnce(new ApiMessageError('conflict', { status: 409 }))
      .mockResolvedValueOnce(latest);
    renderAction();
    fireEvent.click(screen.getByRole('button', { name: i18n.t('catalogDependency.correct') }));
    const confirm = await screen.findByRole('button', { name: i18n.t('common.confirm') });
    await waitFor(() => expect(confirm).toBeEnabled());

    fireEvent.click(confirm);
    await waitFor(() => expect(api.loadDependencyDecisions).toHaveBeenCalledTimes(2));
    expect(api.saveDependencyDecision).toHaveBeenCalledTimes(1);
    const retryConfirm = await screen.findByRole('button', {
      name: new RegExp(i18n.t('common.confirm'))
    });
    fireEvent.click(retryConfirm);
    await waitFor(() => expect(api.saveDependencyDecision).toHaveBeenCalledTimes(2));
    expect(api.saveDependencyDecision.mock.calls[1]?.[1]).toMatchObject({ revision: latest.revision });
  });
});

function renderAction(actionProps: ServiceDependencyProps = props) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false }
    }
  });
  return render(
    <I18nextProvider i18n={i18n}>
      <App>
        <QueryClientProvider client={client}>
          <ServiceDependencyAction {...actionProps} />
        </QueryClientProvider>
      </App>
    </I18nextProvider>
  );
}

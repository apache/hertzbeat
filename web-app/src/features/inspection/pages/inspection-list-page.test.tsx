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
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { InspectionListPage } from './inspection-list-page';
import type { WorkflowCatalogItem } from '../model/workflow-contract';
import { useWorkflowCatalog } from '../controller/use-workflow-catalog';
import { useInspectionListController } from '../controller/use-inspection-list-controller';
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));
vi.mock('../controller/use-workflow-catalog', () => ({ useWorkflowCatalog: vi.fn() }));
vi.mock('../controller/use-inspection-list-controller', () => ({ useInspectionListController: vi.fn() }));
vi.mock('../controller/use-workflow-maintenance', async importOriginal => ({
  ...(await importOriginal<typeof import('../controller/use-workflow-maintenance')>()),
  useDeletionJobs: () => ({ jobs: { data: [], isError: false }, busy: false, failed: false, retry: vi.fn() })
}));
afterEach(cleanup);
function Location() {
  const { pathname, search } = useLocation();
  return <output>{pathname + search}</output>;
}
function setup(overrides: Partial<WorkflowCatalogItem> = {}, names = ['Alpha', 'Beta']) {
  vi.mocked(useWorkflowCatalog).mockReturnValue({
    data: {
      catalog: {
        items: names.map((name, index) => ({
          id: `00000000-0000-4000-8000-00000000000${index}`,
          name,
          draftVersion: 1,
          publishedVersion: 0,
          scope: { origins: [], references: 0 },
          recentRun: null,
          schedule: null,
          ...overrides
        })),
        total: names.length,
        page: 0,
        size: 10
      },
      dispatchEnabled: false
    }
  } as unknown as ReturnType<typeof useWorkflowCatalog>);
  vi.mocked(useInspectionListController).mockReturnValue({
    data: [],
    isSuccess: true
  } as unknown as ReturnType<typeof useInspectionListController>);
  render(
    <MemoryRouter>
      <InspectionListPage />
      <Location />
    </MemoryRouter>
  );
}
it('does not show an empty legacy section beneath populated workflows', () => {
  setup();
  expect(screen.getByRole('link', { name: 'Alpha' })).toHaveAttribute(
    'href',
    '/inspections/00000000-0000-4000-8000-000000000000/edit'
  );
  expect(screen.queryByText('inspection.workflow.previousPlans')).not.toBeInTheDocument();
  expect(screen.queryByText('inspection.empty')).not.toBeInTheDocument();
});
it('submits a trimmed server-side search rather than fetching each row', () => {
  setup();
  const input = screen.getByRole('searchbox', { name: 'inspection.workspace.search' });
  fireEvent.change(input, { target: { value: ' beta ' } });
  fireEvent.keyDown(input, { key: 'Enter', code: 'Enter', charCode: 13 });
  expect(useWorkflowCatalog).toHaveBeenLastCalledWith(1, 'beta');
  expect(screen.getAllByText('inspection.catalog.neverRun')).toHaveLength(2);
});

it('separates execution status from failed business checks and links the frozen result', () => {
  setup({
    recentRun: {
      id: '00000000-0000-4000-8000-000000000009',
      status: 'SUCCEEDED',
      createdAt: 1000,
      finishedAt: 2000,
      checkOutcome: 'FAILED'
    }
  });
  expect(screen.getAllByText('inspection.catalog.checks.FAILED')).toHaveLength(2);
  expect(screen.queryByText('inspection.catalog.neverRun')).not.toBeInTheDocument();
  expect(screen.getAllByRole('link', { name: 'inspection.catalog.viewResult' })[0]).toHaveAttribute(
    'href',
    '/inspections/00000000-0000-4000-8000-000000000000/edit?run=00000000-0000-4000-8000-000000000009'
  );
});

it('opens URL recording as the primary action on an empty list and keeps the advanced canvas available', () => {
  setup({}, []);
  const practice = screen.getByRole('link', { name: 'inspection.practice.entry' });
  expect(practice).toHaveAttribute('href', '/inspections/new?mode=practice');
  expect(practice).not.toHaveAttribute('target');
  expect(screen.getByText('inspection.empty')).toBeInTheDocument();
  const record = screen.getByRole('button', { name: 'inspection.recorder.direct.fromUrl' });
  expect(record).toHaveClass('ant-btn-primary');
  fireEvent.click(record);
  expect(screen.getByText('/inspections/new?mode=record')).toBeInTheDocument();
  const canvas = screen.getByRole('link', { name: 'inspection.recorder.direct.advancedCanvas' });
  expect(canvas).toHaveAttribute('href', '/inspections/new?mode=canvas');
  fireEvent.click(canvas);
  expect(screen.getByText('/inspections/new?mode=canvas')).toBeInTheDocument();
});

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

import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { InspectionDetailRoute, InspectionEditorRoute } from './inspection-route-pages';

const runId = 'd4f915eb-a910-407b-a938-830a8a593094';
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));
vi.mock('../controller/use-inspection-detail-controller', () => ({
  useInspectionDetailController: () => ({
    task: {
      data: {
        id: 17,
        name: 'Prior inspection',
        targetUrl: 'https://example.test',
        planVersion: 2,
        timeoutMs: 1000,
        workflowJson: '{}'
      }
    },
    runs: { data: [{ id: runId, status: 'PASSED', startedAt: 1000, durationMs: 21 }] }
  })
}));
vi.mock('./workflow-editor-page', () => ({ WorkflowEditorPage: () => <div>Workflow editor</div> }));
vi.mock('./workflow-detail-page', () => ({ WorkflowDetailPage: () => null }));
vi.mock('./workflow-run-page', () => ({ WorkflowRunPage: () => null }));
afterEach(cleanup);

it('opens a prior edit bookmark at the plan history and links to the recorded run', async () => {
  render(
    <MemoryRouter initialEntries={['/inspections/17/edit']}>
      <Routes>
        <Route path="/inspections/:inspectionId/edit" element={<InspectionEditorRoute />} />
        <Route path="/inspections/:inspectionId" element={<InspectionDetailRoute />} />
      </Routes>
    </MemoryRouter>
  );
  expect(await screen.findByRole('heading', { name: 'Prior inspection' })).toBeInTheDocument();
  expect(screen.getByRole('columnheader', { name: 'common.actions' })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'inspection.viewRun' })).toHaveAttribute(
    'href',
    '/inspections/17/runs/' + runId
  );
  expect(screen.queryByRole('button', { name: 'inspection.runNow' })).toBeNull();
  expect(screen.queryByRole('link', { name: 'inspection.edit' })).toBeNull();
});

it('retains the authoring entry for versioned workflows', () => {
  render(
    <MemoryRouter initialEntries={['/inspections/' + runId + '/edit']}>
      <Routes>
        <Route path="/inspections/:inspectionId/edit" element={<InspectionEditorRoute />} />
      </Routes>
    </MemoryRouter>
  );
  expect(screen.getByText('Workflow editor')).toBeInTheDocument();
});

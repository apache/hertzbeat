/*
 * Licensed to the Apache Software Foundation (ASF) under one
 * or more contributor license agreements.  See the NOTICE file
 * distributed with this work for additional information
 * regarding copyright ownership.  The ASF licenses this file
 * to you under the Apache License, Version 2.0 (the
 * "License"); you may not use this file except in compliance
 * with the License.  You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing,
 * software distributed under the License is distributed on an
 * "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
 * KIND, either express or implied.  See the License for the
 * specific language governing permissions and limitations
 * under the License.
 */

import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { WorkflowRunPage } from './workflow-run-page';
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) =>
      (
        ({ 'inspection.workflow.htmlReport': 'HTML report', 'inspection.workflow.download': 'Download' }) as Record<
          string,
          string
        >
      )[key] ?? key,
    i18n: { language: 'en-US' }
  })
}));
vi.mock('../controller/use-workflow-queries', () => ({
  useWorkflowRun: () => ({
    run: { data: { status: 'SUCCEEDED', processCleaned: true } },
    receipts: {
      data: [
        {
          nodeRunId: 'report',
          nodeId: 'qa-persistent-html-report',
          action: 'report',
          state: 'COMPLETED',
          detailJson: JSON.stringify({
            htmlArtifactRef: '382be305-bc4d-4c72-a95a-4d9fa717e0f9.html',
            outputs: { artifactRef: '382be305-bc4d-4c72-a95a-4d9fa717e0f9.html' }
          })
        },
        {
          nodeRunId: 'close',
          nodeId: 'close-qa-persistent-html-report',
          action: 'browserClose',
          state: 'COMPLETED',
          detailJson: '{}'
        }
      ]
    },
    active: false,
    failed: false
  })
}));
vi.mock('../controller/use-workflow-artifact', () => ({
  useWorkflowArtifact: () => ({ html: '<html><body><img src="data:image/png;base64,AA=="></body></html>' }),
  useWorkflowDownload: () => ({ download: vi.fn(), failed: false })
}));
it('normal report and compiler-close rows collide by substring, exact cell selects correct expandable artifact row', () => {
  render(
    <MemoryRouter>
      <WorkflowRunPage />
    </MemoryRouter>
  );
  const rows = screen.getAllByRole('row');
  expect(rows.filter(r => r.textContent?.includes('qa-persistent-html-report'))).toHaveLength(2);
  const row = screen.getByRole('cell', { name: 'qa-persistent-html-report' }).closest('tr')!;
  expect(row.getAttribute('data-row-key')).toBe('report');
  expect(within(row).getByRole('button', { name: 'Download HTML' })).toBeTruthy();
  fireEvent.click(row.querySelector('button.ant-table-row-expand-icon')!);
  expect(screen.getByTitle('HTML report')).toHaveAttribute('sandbox', '');
  expect(screen.getByTitle('HTML report')).toHaveAttribute('srcdoc', expect.stringContaining('<img'));
});

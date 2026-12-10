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
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InspectionRunDetailPage } from './inspection-run-detail-page';

const fixture = vi.hoisted(() => ({ controller: vi.fn(), create: vi.fn(), revoke: vi.fn() }));
vi.mock('../controller/use-inspection-detail-controller', () => ({ useInspectionRunController: fixture.controller }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

function controller(screenshot = {}) {
  return {
    task: { data: { name: 'Internal proof' } },
    run: {
      data: {
        planId: 3,
        planVersion: 1,
        startedAt: 1,
        durationMs: 1200,
        status: 'PASSED',
        executionMode: 'DETERMINISTIC_TEST',
        reportStatus: 'NOT_STARTED',
        artifactStatus: 'COMPLETE',
        cleanupStatus: 'COMPLETE',
        screenshotRunId: 'proof',
        stepResultsJson: '[{"index":0,"nodeId":"check","type":"assert","status":"PASSED","durationMs":3}]'
      }
    },
    screenshot
  };
}

describe('inspection evidence rendering', () => {
  beforeEach(() => {
    fixture.create.mockReturnValue('blob:inspection-proof');
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: fixture.create });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: fixture.revoke });
  });
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('renders structured node results and screenshot without claiming an HTML report or real-model pass', async () => {
    fixture.controller.mockReturnValue(controller({ data: new Blob(['synthetic'], { type: 'image/png' }) }));
    const view = render(
      <MemoryRouter>
        <InspectionRunDetailPage />
      </MemoryRouter>
    );
    expect(screen.getByText('inspection.internalFixture')).toBeInTheDocument();
    expect(screen.getByText('inspection.htmlReportUnavailable')).toBeInTheDocument();
    expect(screen.getByText('check')).toBeInTheDocument();
    expect(screen.getByText('assert')).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole('img', { name: 'inspection.screenshotAlt' })).toHaveAttribute(
        'src',
        'blob:inspection-proof'
      )
    );
    view.unmount();
    expect(fixture.revoke).toHaveBeenCalledWith('blob:inspection-proof');
  });
  it('shows failed screenshot retrieval and malformed step data instead of success placeholders', () => {
    const value = controller({ isError: true });
    value.run.data.stepResultsJson = '{';
    fixture.controller.mockReturnValue(value);
    render(
      <MemoryRouter>
        <InspectionRunDetailPage />
      </MemoryRouter>
    );
    expect(screen.getByText('inspection.screenshotUnavailable')).toBeInTheDocument();
    expect(screen.getByText('inspection.stepsResultUnavailable')).toBeInTheDocument();
    expect(screen.queryByRole('img', { name: 'inspection.screenshotAlt' })).not.toBeInTheDocument();
  });
});

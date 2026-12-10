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
import { afterEach, expect, it, vi } from 'vitest';
import type { ReportEntry } from '../model/workflow-report-contract';
import { InspectionScreenshot } from './workflow-screenshot';
const fixture = vi.hoisted(() => ({ artifact: vi.fn() }));
vi.mock('../controller/use-workflow-artifact', () => ({ useWorkflowArtifact: fixture.artifact }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);
it('shows a concise missing-image state for existing evidence without inventing a cause', () => {
  render(<InspectionScreenshot runId="run" entry={{ action: 'inspection', screenshotRef: '' } as ReportEntry} />);
  expect(screen.getByRole('status')).toHaveTextContent('inspection.screenshotNotRecorded');
  expect(screen.queryByRole('img')).not.toBeInTheDocument();
});
it('loads the screenshot belonging to the selected run', () => {
  fixture.artifact.mockReturnValue({ url: 'blob:synthetic-image', failed: false });
  render(
    <InspectionScreenshot
      runId="selected-run"
      entry={{ action: 'inspection', screenshotRef: 'capture.png' } as ReportEntry}
    />
  );
  expect(fixture.artifact).toHaveBeenCalledWith('selected-run', 'capture.png');
  expect(screen.getByRole('img')).toHaveAttribute('src', 'blob:synthetic-image');
});
it('shows recorded capture failures without suppressing the inspection result', () => {
  render(
    <InspectionScreenshot runId="run" entry={{ action: 'inspection', artifactStatus: 'SIZE_LIMIT' } as ReportEntry} />
  );
  expect(screen.getByRole('status')).toHaveTextContent('inspection.screenshotSizeLimit');
});

it('shows an unavailable message when recorded image bytes cannot be decoded', () => {
  fixture.artifact.mockReturnValue({ url: 'blob:invalid-image', failed: false });
  render(
    <InspectionScreenshot runId="run" entry={{ action: 'inspection', screenshotRef: 'capture.png' } as ReportEntry} />
  );
  fireEvent.error(screen.getByRole('img'));
  expect(screen.getByRole('alert')).toHaveTextContent('inspection.screenshotUnavailable');
  expect(screen.queryByRole('img')).not.toBeInTheDocument();
});

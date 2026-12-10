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
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { NodeEvidence } from './workflow-run-evidence';
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../controller/use-workflow-artifact', () => ({
  useWorkflowArtifact: () => ({}),
  useWorkflowDownload: () => ({})
}));
it('shows actual receipt mode and never infers historical mode from current canvas', () => {
  const receipt = {
    nodeRunId: 'n',
    nodeId: 'check',
    action: 'browserCheck',
    state: 'COMPLETED',
    detailJson: '{}',
    createdAt: 1,
    finishedAt: 2
  };
  const view = render(<NodeEvidence runId="run" receipt={receipt} />);
  expect(screen.getByText(/inspection.replayProfile.notRecorded/)).toBeTruthy();
  view.rerender(
    <NodeEvidence
      runId="run"
      receipt={{ ...receipt, detailJson: JSON.stringify({ replayProfile: 'authorized-site-v1' }) }}
    />
  );
  expect(screen.getByText(/inspection.replayProfile.authorized/)).toBeTruthy();
  view.rerender(
    <NodeEvidence runId="run" receipt={{ ...receipt, detailJson: JSON.stringify({ replayProfile: 'default' }) }} />
  );
  expect(screen.getByText(/inspection.replayProfile.default/)).toBeTruthy();
});

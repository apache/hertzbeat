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
import { receiptFiles, receiptTechnicalDetail } from '../model/workflow-contract';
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

it('renders only the allowlisted server receipt projection', () => {
  const detail = {
    invocationId: 'invocation-1',
    parentInvocationId: 'invocation-root',
    executionScopeId: 'scope-1',
    modelProfile: 'profile@1',
    workflowRef: 'workflow@3',
    collector: 'main-default-collector',
    replayProfile: 'authorized-site-v1',
    errorCode: 'BUSINESS_ASSERTION_FAILURE',
    budget: {
      runDeadline: 100_000,
      runRemainingMs: 80_000,
      actionTimeoutMs: 20_000,
      credentialRef: 'must-not-render'
    },
    browser: {
      runId: 'browser-run',
      passed: false,
      failureKind: 'BUSINESS_ASSERTION_FAILURE',
      durationMs: 321,
      screenshotAvailable: true,
      executionMode: 'REAL_MODEL',
      stage: 'business-check',
      modelRequestsUsed: 2,
      modelRequestBudget: 4,
      apiKey: 'must-not-render',
      steps: [
        {
          index: 1,
          type: 'assertText',
          status: 'FAILED',
          durationMs: 120,
          failureKind: 'BUSINESS_ASSERTION_FAILURE',
          extractedText: 'sensitive-extracted-text',
          callArguments: { password: 'must-not-render' },
          evidence: {
            startedAt: 10,
            challenge: 'UNKNOWN',
            screenshotStatus: 'COMPLETE',
            screenshotRef: '11111111-1111-4111-8111-111111111111.png',
            captureDurationMs: 40,
            controls: [
              {
                role: 'submit',
                ref: 'submit',
                type: 'submit',
                rect: { x: 1, y: 2, width: 30, height: 20 },
                label: 'must-not-render'
              }
            ],
            network: {
              reason: 'LOGIN_FAILED',
              method: 'POST',
              resourceType: 'fetch',
              outcome: 'BLOCKED_LOGIN',
              origin: 'http://127.0.0.1:18080',
              phase: 'login-submit',
              authorization: 'must-not-render'
            },
            pageText: 'must-not-render'
          }
        },
        {
          credentialRef: 'must-not-render',
          unknown: 'must-not-render'
        }
      ]
    },
    outputs: {
      passed: false,
      artifactRef: '22222222-2222-4222-8222-222222222222.png',
      durationMs: 321,
      text: 'sensitive-output-text',
      saved: false,
      unknownArtifactRef: '33333333-3333-4333-8333-333333333333.png',
      unknown: 'must-not-render'
    },
    delivery: {
      state: 'FAILED',
      errorCode: 'SMTP_UNAVAILABLE',
      transport: 'smtp',
      password: 'must-not-render'
    },
    credentialRef: 'must-not-render',
    unknown: { password: 'must-not-render' }
  };
  const receipt = {
    nodeRunId: 'node-run',
    nodeId: 'check',
    action: 'browserCheck',
    state: 'FAILED',
    detailJson: JSON.stringify(detail),
    createdAt: 1,
    finishedAt: 2
  };
  const view = render(<NodeEvidence runId="run" receipt={receipt} />);
  const technical = JSON.parse(view.container.querySelector('pre')?.textContent ?? '{}');

  expect(receiptTechnicalDetail(receipt)).toMatchObject({
    invocationId: 'invocation-1',
    budget: { runDeadline: 100_000, runRemainingMs: 80_000, actionTimeoutMs: 20_000 },
    browser: {
      runId: 'browser-run',
      passed: false,
      steps: [
        {
          index: 1
        }
      ]
    },
    outputs: { passed: false, saved: false },
    delivery: { state: 'FAILED', errorCode: 'SMTP_UNAVAILABLE', transport: 'smtp' }
  });
  expect(technical).toEqual(receiptTechnicalDetail(receipt));
  expect(technical.browser.steps[0]).not.toHaveProperty('extractedText');
  expect(technical.browser.steps[0]).not.toHaveProperty('evidence');
  expect(technical.outputs).not.toHaveProperty('text');
  expect(receiptFiles(receipt)).toEqual(['22222222-2222-4222-8222-222222222222.png']);
  expect(receiptFiles(receipt)).not.toContain('33333333-3333-4333-8333-333333333333.png');
  expect(view.container.textContent).not.toContain('must-not-render');
  expect(view.container.textContent).not.toContain('credentialRef');
  expect(view.container.textContent).not.toContain('password');
  expect(view.container.textContent).not.toContain('authorization');
  expect(view.container.textContent).not.toContain('sensitive-extracted-text');
  expect(view.container.textContent).not.toContain('sensitive-output-text');
});

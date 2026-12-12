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
import { fireEvent, render, screen, cleanup, within, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { executionDuration } from '../model/workflow-presentation';
import { WorkflowTrajectory } from './workflow-run-trajectory';
import type { WorkflowRun } from '../model/workflow-contract';
import type { ReportEntry } from '../model/workflow-report-contract';
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }) }));
vi.mock('./workflow-run-inspector', () => ({
  InspectionStepEvidence: () => <div>Recorded output</div>,
  RunScreenshot: () => <img alt="Recorded screenshot" />
}));
vi.mock('./workflow-screenshot', () => ({ InspectionScreenshot: () => <div>Recorded screenshot</div> }));
afterEach(cleanup);
const run = { id: 'run', workflowRef: 'root@1', startedAt: 100, finishedAt: 200 } as WorkflowRun;
const entries: ReportEntry[] = [
  {
    nodeId: 'check',
    nodeRunId: 'receipt',
    workflowRef: 'root@1',
    action: 'inspection',
    title: 'Synthetic check',
    state: 'COMPLETED',
    createdAt: 100,
    durationMs: 100,
    errorCode: '',
    expected: 'Synthetic expectation',
    steps: [
      { index: 0, type: 'assert', instruction: 'Synthetic expectation', status: 'PASSED', errorCode: '', observed: '' }
    ]
  }
];
const props = () => ({
  run,
  name: 'Frozen workflow',
  entries,
  selected: undefined,
  select: vi.fn(),
  close: vi.fn(),
  backAction: null,
  openReport: vi.fn()
});

it('links practice text results to the assertion receipt even when a failed check completes the workflow', async () => {
  const trial = { ...run, workflowRef: 'root@draft-1', status: 'SUCCEEDED' };
  const base = {
    ...entries[0]!,
    workflowRef: trial.workflowRef,
    executionScopeId: 'root',
    executionMode: 'REAL_BROWSER',
    target: 'http://practice.hertzbeat.invalid/en-us/'
  };
  const open = { ...base, action: 'browserOpen', nodeRunId: 'opened', steps: [] };
  const assertion = {
    ...base,
    action: 'browserCheck',
    outcome: 'FAILED',
    errorCode: 'BUSINESS_ASSERTION_FAILURE',
    steps: [
      { index: 0, type: 'assertText', instruction: 'missing-service', status: 'FAILED', errorCode: '', observed: '' }
    ]
  };
  const actions = { ...props(), run: trial };
  const view = render(<WorkflowTrajectory {...actions} entries={[open, assertion]} />);
  expect(screen.getByText('inspection.practice.resultMissing')).toBeVisible();
  expect(await screen.findByText('inspection.practice.evidenceHint')).toHaveAttribute('data-practice-tour', 'evidence');
  expect(actions.select).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.practice.resultEvidence' }));
  expect(actions.select).toHaveBeenCalledWith(assertion.nodeRunId);
  view.rerender(<WorkflowTrajectory {...actions} selected={assertion.nodeRunId} entries={[open, assertion]} />);
  await waitFor(() => expect(document.querySelector('[data-practice-tour]')).toBeNull());
  const passed = {
    ...assertion,
    outcome: 'PASSED',
    errorCode: '',
    steps: [{ ...assertion.steps[0]!, status: 'PASSED' }]
  };
  view.rerender(<WorkflowTrajectory {...actions} entries={[open, passed]} />);
  expect(screen.getByText('inspection.practice.resultFound')).toBeVisible();
  const loginFailure = { ...base, action: 'browserLogin', nodeRunId: 'login', state: 'FAILED', steps: [] };
  view.rerender(<WorkflowTrajectory {...actions} entries={[open, loginFailure]} />);
  expect(screen.getByText('inspection.practice.resultStopped')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.practice.resultEvidence' }));
  expect(actions.select).toHaveBeenLastCalledWith('login');
  view.rerender(<WorkflowTrajectory {...actions} entries={[open, { ...passed, executionMode: 'MOCK' }]} />);
  expect(screen.queryByText('inspection.practice.resultFound')).toBeNull();
  view.rerender(<WorkflowTrajectory {...actions} entries={[{ ...open, target: 'https://example.org/' }, passed]} />);
  expect(screen.queryByRole('button', { name: 'inspection.practice.resultEvidence' })).toBeNull();
  expect(document.querySelector('[data-practice-tour]')).toBeNull();
});
it('opens records and expands actual steps without presenting an empty inspector', () => {
  const actions = props();
  render(<WorkflowTrajectory {...actions} />);
  expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.trace.toggleSteps' }));
  expect(screen.getByText('inspection.execution.step.assert')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Synthetic check.*Synthetic expectation/ }));
  expect(actions.select).toHaveBeenCalledWith('receipt');
  fireEvent.click(screen.getByRole('button', { name: 'inspection.trace.canvas' }));
  expect(actions.close).toHaveBeenCalledOnce();
});
it('keeps inspector tabs read-only and closes selection without leaving the run', () => {
  const actions = props();
  render(<WorkflowTrajectory {...actions} selected="receipt" />);
  expect(screen.getByRole('complementary', { name: 'inspection.trace.inspector' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: 'inspection.trace.input' }));
  expect(screen.getByRole('tab', { name: 'inspection.trace.input' })).toHaveAttribute('aria-selected', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'inspection.trace.closeInspector' }));
  expect(actions.select).toHaveBeenCalledWith(undefined);
});

it('keeps operator result text out of the technical projection', () => {
  const sensitiveEntry = {
    ...entries[0]!,
    target: 'https://example.invalid/private-target',
    expected: 'sensitive-expected',
    observed: 'sensitive-observed',
    text: 'sensitive-output-text',
    steps: [
      {
        ...entries[0]!.steps![0]!,
        instruction: 'sensitive-instruction',
        observed: 'sensitive-step-observed'
      }
    ]
  };
  render(<WorkflowTrajectory {...props()} selected="receipt" entries={[sensitiveEntry]} />);
  fireEvent.click(screen.getByRole('tab', { name: 'inspection.execution.technical' }));
  const technical = within(screen.getByRole('tabpanel', { name: 'inspection.execution.technical' }));
  const projection = technical.getByText(/"nodeId": "check"/).closest('pre');

  expect(projection).toHaveTextContent('"nodeRunId": "receipt"');
  expect(projection).not.toHaveTextContent('sensitive-expected');
  expect(projection).not.toHaveTextContent('sensitive-observed');
  expect(projection).not.toHaveTextContent('sensitive-output-text');
  expect(projection).not.toHaveTextContent('sensitive-instruction');
  expect(projection).not.toHaveTextContent('sensitive-step-observed');
});

it('renders login discovery evidence without negative step numbers or credential data', () => {
  const loginSteps = [
    { index: -2, type: 'login-discovery-visual', instruction: '', status: 'PASSED', errorCode: '', observed: '' },
    { index: -1, type: 'login', instruction: '', status: 'PASSED', errorCode: '', observed: '' }
  ];
  render(
    <WorkflowTrajectory {...props()} entries={[{ ...entries[0]!, steps: [...loginSteps, ...entries[0]!.steps!] }]} />
  );
  fireEvent.click(screen.getByRole('button', { name: 'inspection.trace.toggleSteps' }));
  expect(screen.getByText('inspection.execution.step.login-discovery-visual')).toBeInTheDocument();
  expect(screen.getByText('inspection.execution.step.login')).toBeInTheDocument();
  expect(screen.queryByText('-1')).not.toBeInTheDocument();
});

it('shows the exact failed login phase and safe control identity in the output tab', () => {
  render(
    <WorkflowTrajectory
      {...props()}
      selected="receipt"
      entries={[
        {
          ...entries[0]!,
          steps: [
            {
              index: -100,
              type: 'login-password-fill',
              status: 'FAILED',
              instruction: '',
              observed: '',
              errorCode: 'LOGIN_DISCOVERY_STALE',
              durationMs: 15,
              evidence: {
                network: {
                  reason: 'LOGIN_NETWORK_ORIGIN_BLOCKED',
                  method: 'GET',
                  resourceType: 'xhr',
                  outcome: 'BLOCKED_LOGIN',
                  origin: 'https://foreign.invalid:8443',
                  navigation: false,
                  firstBlockedAt: 90,
                  phase: 'login-submit'
                },
                startedAt: 100,
                challenge: 'UNKNOWN',
                screenshotStatus: 'SECRET_PHASE',
                controls: [
                  { role: 'password', ref: 'e1', type: 'password', rect: { x: 1, y: 2, width: 30, height: 20 } }
                ]
              }
            }
          ]
        }
      ]}
    />
  );
  fireEvent.click(screen.getByRole('tab', { name: 'inspection.trace.output' }));
  expect(screen.getByText('LOGIN_DISCOVERY_STALE')).toBeInTheDocument();
  expect(screen.getByText('e1 password')).toBeInTheDocument();
  expect(screen.getByText('https://foreign.invalid:8443')).toBeInTheDocument();
  expect(screen.getByText('GET · xhr')).toBeInTheDocument();
  expect(screen.getByText('inspection.loginEvidence.network.navigation.no')).toBeInTheDocument();
  expect(screen.getByText('inspection.execution.step.login-submit')).toBeInTheDocument();
  expect(screen.getByText('inspection.loginEvidence.screenshot.SECRET_PHASE')).toBeInTheDocument();
  expect(screen.queryByText('inspection.loginEvidence.captureDuration')).not.toBeInTheDocument();
  expect(screen.getByText('inspection.loginEvidence.challenge.UNKNOWN')).toBeInTheDocument();
});

it.each([undefined, 0, 1712])(
  'shows the login step total and its recorded evidence duration (%s) in Output',
  captureDurationMs => {
    const step = {
      index: -1,
      type: 'login-navigation',
      status: 'PASSED',
      instruction: '',
      observed: '',
      errorCode: '',
      durationMs: 20411,
      evidence: {
        startedAt: 1,
        challenge: 'UNKNOWN',
        screenshotStatus: 'PREFILLED_FIELDS',
        controls: [],
        ...(captureDurationMs === undefined ? {} : { captureDurationMs })
      }
    };
    render(<WorkflowTrajectory {...props()} selected="receipt" entries={[{ ...entries[0]!, steps: [step] }]} />);
    fireEvent.click(screen.getByRole('tab', { name: 'inspection.trace.output' }));
    const output = within(screen.getByRole('tabpanel', { name: 'inspection.trace.output' }));
    fireEvent.click(output.getByText('inspection.execution.step.login-navigation'));
    expect(output.getByRole('status')).toHaveTextContent('inspection.loginEvidence.screenshot.PREFILLED_FIELDS');
    expect(output.getByText('inspection.loginEvidence.duration').nextElementSibling?.textContent).toBe(
      executionDuration('en-US', step.durationMs)
    );
    const label = output.queryByText('inspection.loginEvidence.captureDuration');
    if (captureDurationMs === undefined) expect(label).not.toBeInTheDocument();
    else expect(label?.nextElementSibling?.textContent).toBe(executionDuration('en-US', captureDurationMs));
  }
);

it('identifies login completion as the failed phase instead of implying the business assertion ran', () => {
  render(
    <WorkflowTrajectory
      {...props()}
      selected="receipt"
      entries={[
        {
          ...entries[0]!,
          state: 'FAILED',
          outcome: 'INCOMPLETE',
          errorCode: 'CREDENTIAL_ORIGIN_MISMATCH',
          steps: [
            {
              index: -115,
              type: 'login-sanitization',
              status: 'FAILED',
              durationMs: 14,
              errorCode: 'CREDENTIAL_ORIGIN_MISMATCH',
              instruction: '',
              observed: ''
            },
            {
              index: 0,
              type: 'assert',
              status: 'NOT_RECORDED',
              errorCode: '',
              instruction: 'Synthetic assertion',
              observed: ''
            }
          ]
        }
      ]}
    />
  );
  expect(screen.getByText('inspection.trace.failedPhase')).toBeInTheDocument();
  expect(screen.getByText('inspection.execution.step.login-sanitization')).toBeInTheDocument();
  expect(screen.getByText('CREDENTIAL_ORIGIN_MISMATCH')).toBeInTheDocument();
});

it('shows independent child lifecycle states in expandable invocation groups without duplicate lifecycle rows', async () => {
  const { TrajectoryLedger } = await import('./workflow-trajectory-ledger');
  const base = entries[0]!;
  const lifecycle = (id: string, parent: string, state: string): ReportEntry => ({
    ...base,
    nodeRunId: `invocation-${id}`,
    nodeId: '',
    action: 'control',
    title: '',
    workflowRef: parent ? 'child@1' : 'root@1',
    invocationId: id,
    parentInvocationId: parent,
    executionScopeId: parent ? `child:${id}` : 'root',
    state
  });
  const values = [
    lifecycle('root', '', 'UNKNOWN'),
    lifecycle('one', 'root', 'COMPLETED'),
    { ...base, nodeRunId: 'one-check', workflowRef: 'child@1', invocationId: 'one', parentInvocationId: 'root' },
    lifecycle('two', 'root', 'UNKNOWN'),
    {
      ...base,
      nodeRunId: 'two-check',
      workflowRef: 'child@1',
      invocationId: 'two',
      parentInvocationId: 'root',
      state: 'UNKNOWN'
    }
  ];
  const select = vi.fn();
  const { container, rerender } = render(
    <TrajectoryLedger run={run} entries={values} select={select} selected={undefined} collapsed={false} />
  );
  const first = container.querySelector('details[data-invocation="one"]')!;
  const second = container.querySelector('details[data-invocation="two"]')!;
  expect(first.parentElement).toBe(container.querySelector('details[data-invocation="root"]'));
  expect(first.querySelector('summary')).toHaveTextContent('inspection.execution.state.COMPLETED');
  expect(second.querySelector('summary')).toHaveTextContent('inspection.execution.state.UNKNOWN');
  expect(screen.getAllByRole('listitem')).toHaveLength(2);
  fireEvent.click(second.querySelector('.inspection-trace__record-select')!);
  expect(select).toHaveBeenCalledWith('two-check');
  rerender(<TrajectoryLedger run={run} entries={values} select={select} selected="two-check" collapsed />);
  expect(first).not.toHaveAttribute('open');
  expect(second).not.toHaveAttribute('open');
});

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
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import type { WorkflowDraft } from '../model/workflow-contract';
import { ReadonlyWorkflowPage } from './readonly-workflow-page';
import { WorkflowRuntimeCanvas } from './workflow-runtime-canvas';
import { useRuntimeView, type RuntimeView } from '../controller/use-runtime-view';
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));
vi.mock('../controller/use-workflow-queries', () => ({ useWorkflowRuns: () => ({ data: [] }) }));
vi.mock('../controller/use-runtime-view', () => ({ useRuntimeView: vi.fn() }));
vi.mock('../flowgram/flowgram-plan-canvas', () => ({ FlowgramPlanCanvas: () => <div>Canvas</div> }));
vi.mock('./workflow-run-inspector', () => ({ WorkflowReportModal: () => <div>Report</div> }));
vi.mock('./workflow-browser-workspace', () => ({
  WorkflowBrowserWorkspace: ({ close, readOnly }: { close: () => void; readOnly?: boolean }) => (
    <div role="dialog" data-read-only={String(readOnly)}>
      <button onClick={close}>close-workspace</button>
    </div>
  )
}));
afterEach(cleanup);
it.each(['pending', 'error', 'success'] as const)('shows the %s evidence state inside the open trajectory', status => {
  const partial = {
    nodeId: 'open',
    nodeRunId: 'open-1',
    workflowRef: 'trial@1',
    action: 'browserOpen',
    title: 'Public page opened',
    state: 'COMPLETED',
    createdAt: 1,
    errorCode: ''
  };
  vi.mocked(useRuntimeView).mockReturnValue({
    run: { data: { workflowRef: 'trial@1', status: 'RUNNING' } },
    report: { isPending: status === 'pending', isError: status === 'error' },
    events: {},
    receipts: {},
    entries: status === 'error' ? [partial] : [],
    ui: { trajectory: true },
    update: vi.fn()
  } as unknown as RuntimeView);
  render(<WorkflowRuntimeCanvas runId="trial" back={vi.fn()} initialTrajectory />);
  const trace = within(screen.getByRole('region', { name: 'inspection.execution.trajectory' }));
  if (status === 'error') {
    expect(trace.getByRole('alert')).toHaveTextContent('inspection.execution.loadFailed');
    expect(trace.getByText(partial.title)).toBeVisible();
  }
  if (status === 'pending') expect(trace.getByRole('status')).toHaveTextContent('common.loading');
  expect(Boolean(trace.queryByText('inspection.execution.noEvidence'))).toBe(status === 'success');
});

it('opens the same workspace directly from a running trajectory and returns to the evidence on close', () => {
  const update = vi.fn();
  const open = vi.fn();
  const view = {
    run: { data: { workflowRef: 'trial@1', status: 'RUNNING' } },
    report: {},
    events: {},
    receipts: {},
    entries: [],
    ui: { trajectory: true },
    update,
    active: true
  } as unknown as RuntimeView;
  vi.mocked(useRuntimeView).mockReturnValue(view);
  const page = (
    <WorkflowRuntimeCanvas
      runId="trial"
      back={vi.fn()}
      recording={{ open, begin: vi.fn(), insert: vi.fn(), targets: [] }}
    />
  );
  const { rerender } = render(page);
  const trajectory = screen.getByRole('region', { name: 'inspection.execution.trajectory' });
  const action = () => within(trajectory).queryByRole('button', { name: 'inspection.browser.title' });
  fireEvent.click(within(trajectory).getByRole('button', { name: 'inspection.browser.title' }));
  expect(screen.getByRole('dialog')).toHaveAttribute('data-read-only', 'true');
  fireEvent.click(screen.getByText('close-workspace'));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(trajectory).toBeVisible();
  expect(open).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();
  vi.mocked(useRuntimeView).mockReturnValue({ ...view, active: false });
  rerender(<WorkflowRuntimeCanvas runId="trial" back={vi.fn()} />);
  expect(action()).not.toBeInTheDocument();
});
it('opens owner approvals without recording or ownership and dismisses without implicit actions', () => {
  const open = vi.fn();
  const cancel = vi.fn();
  const back = vi.fn();
  const state = {
    run: { data: { workflowRef: 'synthetic@1', status: 'RUNNING' } },
    report: {},
    events: {},
    receipts: {},
    entries: [],
    ui: {},
    update: vi.fn(),
    active: true,
    cancel
  } as unknown as RuntimeView;
  vi.mocked(useRuntimeView).mockReturnValue(state);
  const { rerender } = render(
    <WorkflowRuntimeCanvas
      runId="synthetic"
      back={back}
      recording={{ open, begin: vi.fn(), insert: vi.fn(), targets: [] }}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.open' }));
  expect(open).toHaveBeenCalledWith('synthetic');
  open.mockClear();
  const browser = screen.getByRole('button', { name: 'inspection.browser.title' });
  fireEvent.click(browser);
  fireEvent.click(browser);
  expect(screen.getAllByRole('dialog')).toHaveLength(1);
  expect(screen.getByRole('dialog')).toHaveAttribute('data-read-only', 'true');
  expect(open).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('close-workspace'));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  fireEvent.click(browser);
  fireEvent.click(screen.getByRole('button', { name: 'inspection.workflow.cancel' }));
  expect(cancel).toHaveBeenCalledOnce();
  expect(open).not.toHaveBeenCalled();
  vi.mocked(useRuntimeView).mockReturnValue({ ...state, active: false });
  rerender(<WorkflowRuntimeCanvas runId="synthetic" back={back} />);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'inspection.browser.title' })).not.toBeInTheDocument();
});
it('keeps recorded evidence reachable when an execution-only run has no editor canvas', () => {
  const update = vi.fn();
  vi.mocked(useRuntimeView).mockReturnValue({
    run: { data: { workflowRef: 'synthetic@1', status: 'SUCCEEDED' } },
    canvas: undefined,
    report: {},
    events: {},
    receipts: {},
    entries: [],
    ui: {},
    update,
    active: false
  } as unknown as RuntimeView);
  render(<WorkflowRuntimeCanvas runId="synthetic" back={vi.fn()} />);
  expect(screen.getByText('inspection.workspace.noCanvas')).toBeInTheDocument();
  expect(screen.queryByText('Canvas')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.execution.trajectory' }));
  expect(update).toHaveBeenCalledWith({ trajectory: true });
  fireEvent.click(screen.getByRole('button', { name: 'inspection.execution.report' }));
  expect(update).toHaveBeenCalledWith({ reportOpen: true });
});
it('does not expose a fabricated ready state when the run itself cannot be read', () => {
  vi.mocked(useRuntimeView).mockReturnValue({ run: { isError: true }, canvas: undefined } as unknown as RuntimeView);
  const back = vi.fn();
  render(<WorkflowRuntimeCanvas runId="missing" back={back} />);
  expect(screen.getByText('inspection.execution.snapshotUnavailable')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'inspection.execution.trajectory' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.execution.backEdit' }));
  expect(back).toHaveBeenCalledOnce();
});

it('does not expose approval or recording actions while run metadata is pending', () => {
  vi.mocked(useRuntimeView).mockReturnValue({ run: { isPending: true } } as unknown as RuntimeView);
  render(<WorkflowRuntimeCanvas runId="pending" back={vi.fn()} />);
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

it('preserves execution-only workspace controls and does not carry an open drawer to another run', () => {
  vi.mocked(useRuntimeView).mockReturnValue({
    run: { data: { workflowRef: 'synthetic@1', status: 'RUNNING' } },
    report: {},
    events: {},
    receipts: {},
    entries: [],
    ui: {},
    update: vi.fn(),
    active: true
  } as unknown as RuntimeView);
  const { rerender } = render(<WorkflowRuntimeCanvas runId="one" back={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'inspection.browser.title' }));
  expect(screen.getByRole('dialog')).toHaveAttribute('data-read-only', 'false');
  rerender(<WorkflowRuntimeCanvas runId="two" back={vi.fn()} />);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('gives the execution-only run trajectory the shell workspace and keeps its disclosure inside it', () => {
  vi.mocked(useRuntimeView).mockReturnValue({
    run: { data: { id: 'run', workflowRef: 'workflow@1', status: 'SUCCEEDED' } },
    report: {},
    events: {},
    receipts: {},
    entries: [
      {
        nodeId: 'open',
        nodeRunId: 'open-1',
        invocationId: 'invocation-1',
        workflowRef: 'workflow@1',
        action: 'browserOpen',
        state: 'COMPLETED',
        title: 'Open page',
        createdAt: 1,
        steps: [{ index: 0, type: 'navigate', instruction: 'Open fixture', status: 'PASSED' }]
      }
    ],
    ui: { trajectory: true },
    update: vi.fn(),
    active: false
  } as unknown as RuntimeView);
  const page = (address: string) => (
    <MemoryRouter initialEntries={[address]}>
      <main>
        <ReadonlyWorkflowPage workflow={{ id: 'workflow', name: 'Execution only' } as WorkflowDraft} />
      </main>
    </MemoryRouter>
  );
  render(page('/inspections/workflow/edit?run=run'));
  const toggle = screen.getByRole('button', { name: 'inspection.trace.toggleSteps' });
  expect(screen.getByRole('main').querySelector('[data-inspection-workspace="true"]')).toContainElement(toggle);
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByText('Open fixture')).toBeVisible();

  const trajectory = within(screen.getByRole('region', { name: 'inspection.execution.trajectory' }));
  expect(trajectory.queryByRole('button', { name: 'inspection.execution.backEdit' })).toBeNull();
  fireEvent.click(trajectory.getByRole('button', { name: 'common.back' }));
  expect(screen.getByText('inspection.workspace.noCanvas')).toBeVisible();
  expect(screen.getByRole('main').querySelector('[data-inspection-workspace]')).toBeNull();
});

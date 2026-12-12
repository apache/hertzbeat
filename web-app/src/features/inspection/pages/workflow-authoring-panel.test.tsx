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
import { WorkflowAuthoringPanel } from './workflow-authoring-panel';
import type { useWorkflowAuthoring } from '../controller/use-workflow-authoring';
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/features/model-center/selection', () => ({
  useModelProfileSelection: () => ({ options: [], loading: false, failed: false })
}));
afterEach(cleanup);
it('focuses the request in a non-modal workspace and only generates on explicit preview', () => {
  const generate = vi.fn();
  const close = vi.fn();
  const setInstruction = vi.fn();
  const configure = vi.fn();
  const state = {
    open: true,
    busy: false,
    model: 'synthetic-language@1',
    vision: '',
    scope: '',
    instruction: 'Check the empty table',
    error: '',
    preview: undefined,
    generate,
    close,
    setInstruction,
    setModel: vi.fn(),
    setVision: vi.fn(),
    setScope: vi.fn(),
    apply: vi.fn()
  } as unknown as ReturnType<typeof useWorkflowAuthoring>;
  render(
    <WorkflowAuthoringPanel
      authoring={state}
      draft={{ name: '', canvas: { nodes: [], edges: [] } }}
      configure={configure}
    />
  );
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(screen.getByRole('textbox', { name: 'inspection.authoring.request' })).toHaveFocus();
  expect(generate).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole('textbox', { name: 'inspection.authoring.request' }), {
    target: { value: 'Wait for table' }
  });
  expect(setInstruction).toHaveBeenCalledWith('Wait for table');
  fireEvent.click(screen.getByRole('button', { name: 'inspection.authoring.preview' }));
  expect(generate).toHaveBeenCalledOnce();
  expect(screen.queryByRole('button', { name: 'inspection.authoring.applyChanges' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.workspace.closePanel' }));
  expect(close).toHaveBeenCalledOnce();
});

it('keeps whole-flow creation and examples out of the request panel', () => {
  const state = authoringState();
  const { container } = render(<WorkflowAuthoringPanel authoring={state} draft={emptyDraft} configure={vi.fn()} />);
  expect(screen.queryByText('inspection.authoring.generatePlan')).not.toBeInTheDocument();
  expect(screen.queryByText('inspection.authoring.examples.single.label')).not.toBeInTheDocument();
  expect(container.querySelector('details')).not.toHaveAttribute('open');
});
it('shows modification wording and replaces generate with apply for a proposal', () => {
  const state = authoringState();
  state.preview = { base: emptyDraft, proposal: { name: '', changes: [], additions: [] } };
  render(<WorkflowAuthoringPanel authoring={state} draft={emptyDraft} configure={vi.fn()} />);
  expect(screen.getByRole('textbox', { name: 'inspection.authoring.request' })).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'inspection.authoring.preview' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.authoring.applyChanges' }));
  expect(state.apply).toHaveBeenCalledOnce();
  expect(state.generate).not.toHaveBeenCalled();
});
const emptyDraft = { name: '', canvas: { nodes: [], edges: [] } };
function authoringState() {
  return {
    open: true,
    busy: false,
    model: 'synthetic-language@1',
    vision: '',
    scope: '',
    instruction: '',
    error: '',
    preview: undefined,
    generate: vi.fn(),
    close: vi.fn(),
    setInstruction: vi.fn(),
    setModel: vi.fn(),
    setVision: vi.fn(),
    setScope: vi.fn(),
    apply: vi.fn()
  } as unknown as ReturnType<typeof useWorkflowAuthoring>;
}

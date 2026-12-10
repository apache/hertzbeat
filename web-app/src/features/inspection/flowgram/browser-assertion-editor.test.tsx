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
import 'reflect-metadata';
import type { NodeRenderReturnType, WorkflowJSON } from '@flowgram.ai/free-layout-editor';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useReducer, useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { writeWorkflow } from '../controller/workflow-editor-write';
import type { TrialCheckpointInput } from '../controller/workflow-draft-trial';
import { compileGraphDefinition } from './graph-definition';
import { InspectionNodeContent } from './inspection-node-content';
import { InspectionNodeContext } from './node-properties-context';
import { NodePropertiesLayout } from './node-properties-panel';
import { createDefaultPlanWorkflow } from './workflow';

const flow = vi.hoisted(() => ({ node: vi.fn(), values: vi.fn(), context: vi.fn() }));
const api = vi.hoisted(() => ({ profiles: vi.fn(), trial: vi.fn() }));
vi.mock('@flowgram.ai/free-layout-editor', () => ({
  useCurrentEntity: flow.node,
  useWatchFormValues: flow.values,
  useClientContext: flow.context,
  WorkflowSelectService: class {}
}));
vi.mock('@/features/model-center/selection', () => ({ useModelProfileSelection: api.profiles }));
vi.mock('../api/workflow-api', () => ({ trialWorkflow: api.trial }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function editableCheck(data: Record<string, unknown>) {
  const canvas = createDefaultPlanWorkflow();
  canvas.nodes[0]!.data = { ...canvas.nodes[0]!.data, targetUrl: 'https://example.invalid' };
  canvas.nodes[1]!.data = { ...canvas.nodes[1]!.data, readyText: 'Ready' };
  canvas.nodes[2]!.data = { ...canvas.nodes[2]!.data, ...data };
  return canvas;
}

// FlowGram supplies the selection and form store. Render the registered node's real fields and properties portal.
function NodeEditor({ canvas }: { canvas: WorkflowJSON }) {
  const [selected, select] = useState(false);
  const [, refresh] = useReducer((count: number) => count + 1, 0);
  const node = canvas.nodes.find(node => node.type === 'naturalCheck')!;
  const entity = { id: node.id, flowNodeType: node.type };
  flow.node.mockReturnValue(entity);
  flow.values.mockReturnValue(node.data);
  flow.context.mockReturnValue({
    document: { toJSON: () => canvas },
    selection: { selection: selected ? [entity] : [] },
    get: () => ({ selectNode: () => select(true), clear: () => select(false) })
  });
  const form = {
    setValueIn: (key: string, value: unknown) => {
      node.data = { ...node.data, [key]: value };
      refresh();
    }
  };
  return (
    <NodePropertiesLayout readonly={false}>
      <InspectionNodeContext.Provider value={{ form, selected } as NodeRenderReturnType}>
        <InspectionNodeContent />
      </InspectionNodeContext.Provider>
    </NodePropertiesLayout>
  );
}
function openNode(canvas: WorkflowJSON) {
  api.profiles.mockReturnValue({ options: [{ value: 'vision@1', label: 'Inspection vision' }], failed: false });
  render(<NodeEditor canvas={canvas} />);
  fireEvent.click(screen.getByRole('button', { name: /inspection.node.naturalCheck/ }));
}
function selectValue(label: string, option: string) {
  fireEvent.mouseDown(screen.getByRole('combobox', { name: label }));
  fireEvent.click(screen.getByText(option, { selector: '.ant-select-item-option-content' }));
}
const setMode = (mode: string) => selectValue('inspection.assertionMode.label', 'inspection.assertionMode.' + mode);
const field = (key: string) => screen.getByRole('textbox', { name: key });
const change = (key: string, value: string) => fireEvent.change(field(key), { target: { value } });

function trialPorts() {
  const authorization = { isCurrent: vi.fn(() => true), start: vi.fn().mockResolvedValue('review'), future: vi.fn() };
  const recovery = {
    unresolved: () => false,
    prepared: vi.fn(),
    clear: vi.fn(),
    createCheckpoint: vi.fn(({ content }: TrialCheckpointInput) =>
      Promise.resolve({
        id: 'checkpoint',
        revision: 1,
        editorSessionId: 'editor',
        workflowId: null,
        baseDraftVersion: 0,
        updatedAt: 1,
        editorJson: JSON.stringify(content)
      })
    )
  };
  const run = (canvas: WorkflowJSON) =>
    writeWorkflow('trial', 'Inspection', canvas, undefined, vi.fn(), undefined, undefined, recovery, authorization);
  return { authorization, recovery, run };
}

it('edits the default visual check, switches modes, and submits the reviewed request step through Try draft', async () => {
  const canvas = editableCheck({ prompt: 'Original prompt', extractionPrompt: 'Read ID', modelProfile: 'vision@1' });
  openNode(canvas);
  expect(field('inspection.assertion')).toHaveValue('Original prompt');
  expect(field('inspection.extractionPrompt')).toHaveValue('Read ID');
  change('inspection.assertion', 'Edited visual prompt');
  setMode('assertElement');
  change('inspection.assertionTarget.assertElement', '#complete');
  setMode('assertRequest');
  expect(screen.queryByRole('combobox', { name: 'modelCenter.profiles' })).toBeNull();
  expect(screen.queryByRole('textbox', { name: 'inspection.extractionPrompt' })).toBeNull();
  change('inspection.assertionTarget.assertRequest', ' /api/health ');
  change('inspection.assertionTarget.httpStatus', '404');
  setMode('assertText');
  change('inspection.assertionTarget.assertText', 'Ready');
  expect(screen.queryByRole('textbox', { name: 'inspection.assertionTarget.httpStatus' })).toBeNull();
  setMode('assert');
  expect(field('inspection.assertion')).toHaveValue('Edited visual prompt');
  expect(field('inspection.extractionPrompt')).toHaveValue('Read ID');
  expect(screen.getByText('Inspection vision')).toBeInTheDocument();
  setMode('assertElement');
  expect(field('inspection.assertionTarget.assertElement')).toHaveValue('#complete');
  setMode('assertRequest');
  expect(field('inspection.assertionTarget.httpStatus')).toHaveValue('404');
  expect(screen.getByRole('button', { name: /inspection.node.naturalCheck/ })).toHaveTextContent('/api/health');
  api.trial.mockResolvedValue({ id: 'run', workflowId: 'workflow' });
  const ports = trialPorts();
  expect(await ports.run(canvas)).toMatchObject({ runId: 'run' });
  const definition = api.trial.mock.calls[0]![1] as ReturnType<typeof compileGraphDefinition>;
  expect(ports.authorization.start).toHaveBeenCalledWith(
    expect.objectContaining({ definitionJson: JSON.stringify(definition) })
  );
  expect(api.trial.mock.calls[0]!.slice(5)).toEqual(['checkpoint', 'review']);
  const action = definition.graph.nodes.find(node => node.id === 'plan-check')!.data;
  expect((action.parameters as { steps: unknown }).steps).toStrictEqual([
    { type: 'assertRequest', target: '/api/health', value: '404' }
  ]);
  expect(action).not.toHaveProperty('modelProfile');
  expect(action).not.toHaveProperty('capability');
});

it('marks invalid request fields, refuses the trial before checkpointing, and preserves start authorization', async () => {
  const canvas = editableCheck({
    assertionMode: 'assertRequest',
    assertRequest: '//other.invalid',
    assertRequestStatus: '600'
  });
  openNode(canvas);
  const ports = trialPorts();
  expect(field('inspection.assertionTarget.assertRequest')).toHaveAttribute('aria-invalid', 'true');
  await expect(ports.run(canvas)).rejects.toThrow('INVALID_ASSERTION_PATH');
  change('inspection.assertionTarget.assertRequest', '/health');
  expect(field('inspection.assertionTarget.httpStatus')).toHaveAttribute('aria-invalid', 'true');
  await expect(ports.run(canvas)).rejects.toThrow('INVALID_ASSERTION_STATUS');
  expect(ports.recovery.createCheckpoint).not.toHaveBeenCalled();
  expect(ports.authorization.start).not.toHaveBeenCalled();
  change('inspection.assertionTarget.httpStatus', '');
  ports.authorization.isCurrent.mockReturnValueOnce(false);
  await expect(ports.run(canvas)).rejects.toThrow('BROWSER_TARGET_REVIEW_STALE');
  ports.authorization.start.mockResolvedValueOnce(undefined);
  await expect(ports.run(canvas)).rejects.toThrow('BROWSER_TARGET_START_CANCELLED');
  expect(api.trial).not.toHaveBeenCalled();
  expect(api.profiles).not.toHaveBeenCalled();
});

it('lets the operator select a vision model for folded actions from the current reusable group', () => {
  const canvas = editableCheck({ assertionMode: 'assertText', assertText: 'Ready' });
  canvas.nodes[0]!.data!.editorGroups = [
    { id: 'steps', name: 'Steps', operations: [{ kind: 'wait', target: 'Workspace' }] }
  ];
  canvas.nodes.push({
    id: 'actions',
    type: 'stepGroup',
    data: { groupRef: 'steps', resolvedGroupRef: 'steps', operations: [] }
  });
  const edge = canvas.edges.find(edge => edge.targetNodeID === 'plan-check')!;
  edge.targetNodeID = 'actions';
  canvas.edges.push({ sourceNodeID: 'actions', targetNodeID: 'plan-check' });
  openNode(canvas);
  expect(() => compileGraphDefinition(canvas)).toThrow('MODEL_PROFILE_REQUIRED');
  selectValue('modelCenter.profiles', 'Inspection vision');
  const action = compileGraphDefinition(canvas).graph.nodes.find(node => node.id === 'plan-check')!.data;
  expect(action).toMatchObject({ capability: 'VISION', modelProfile: 'vision@1' });
  expect((action.parameters as { steps: unknown }).steps).toStrictEqual([
    { type: 'wait', target: 'Workspace' },
    { type: 'assertText', target: 'Ready' }
  ]);
});

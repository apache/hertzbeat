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
import { recordingCanvasPreview } from '../model/recording-replay-support';
import { useContext, useRef } from 'react';
import { Button, Input } from 'antd';
import { useTranslation } from 'react-i18next';
import {
  useCurrentEntity,
  useClientContext,
  useWatchFormValues,
  WorkflowSelectService,
  type WorkflowJSON
} from '@flowgram.ai/free-layout-editor';
import { InspectionNodeContext } from './node-properties-context';
import { NodeProperties } from './node-properties-panel';
import type { InspectionNodeKind } from './workflow';
import { nodeTitle } from '../model/workflow-presentation';
import { InspectionNodeIcon } from './node-identity';
import { VariableNodeFields } from './variable-node-fields';
import { BrowserPhaseFields } from './browser-phase-fields';
import { BrowserAssertionFields } from './browser-assertion-fields';
import { assertionMode } from '../model/browser-assertion';
import { AssertionNodeFields, ConditionNodeFields } from './inspection-node-fields';
import { ReadCheckNodeFields } from './read-check-node-fields';
import { ModelProfileField } from './model-profile-field';
import { BatchNodeFields } from './batch-node-fields';
import { MailNodeFields } from './mail-node-fields';
import { ChildWorkflowField } from './child-workflow-field';
import { ReusableGroupFields } from './reusable-group-fields';

export function InspectionNodeContent() {
  const trigger = useRef<HTMLButtonElement>(null);
  const node = useCurrentEntity();
  const nodeRender = useContext(InspectionNodeContext)!;
  const { form } = nodeRender;
  const { t } = useTranslation();
  const type = String(node.flowNodeType) as InspectionNodeKind;
  const editor = useClientContext();
  const nodeData = useWatchFormValues<Record<string, unknown>>(node) ?? {};
  const update = (partial: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(partial)) form?.setValueIn(key, value);
  };
  const title = nodeTitle(t, node.id, type, nodeData);
  const close = () => {
    editor.get<WorkflowSelectService>(WorkflowSelectService).clear();
    trigger.current?.focus();
  };
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="inspection-flow__compact-node"
        onClick={() => {
          editor.get<WorkflowSelectService>(WorkflowSelectService).selectNode(node);
        }}
      >
        <InspectionNodeIcon type={type} />
        <span>
          <small>{t(`inspection.node.${type}`)}</small>
          <strong>{title}</strong>
          <small className="inspection-flow__node-summary">{nodeSummary(type, nodeData)}</small>
        </span>
      </button>
      {type === 'condition' && (
        <div className="inspection-flow__node-body">
          <ConditionNodeFields />
        </div>
      )}
      <NodeProperties selected={nodeRender.selected && editor.selection.selection[0]?.id === node.id} close={close}>
        <div className="inspection-flow__node-body">
          <label>{t('inspection.nodeTitle')}</label>
          <Input
            aria-label={t('inspection.nodeTitle')}
            value={title}
            onChange={event => update({ title: event.target.value, titleSource: 'custom', titleKey: '' })}
          />
          {inspectionFields(type, node.id, nodeData, update, editor.document.toJSON(), t)}
          {!['login', 'openPage'].includes(type) && (
            <Button danger onClick={nodeRender.deleteNode}>
              {t('inspection.deleteNode')}
            </Button>
          )}
        </div>
      </NodeProperties>
    </>
  );
}

function nodeSummary(type: InspectionNodeKind, data: Record<string, unknown>) {
  if (typeof data.targetUrl === 'string' && data.targetUrl) {
    try {
      return new URL(data.targetUrl).origin;
    } catch {
      return '';
    }
  }
  const mode = type === 'naturalCheck' ? assertionMode(data.assertionMode) : 'assert';
  const summary = mode === 'assert' ? (data.prompt ?? data.workflowRef) : mode && data[mode];
  return typeof summary === 'string' ? summary.slice(0, 100) : '';
}

function browserTarget(workflow: WorkflowJSON) {
  return (workflow.nodes.find(node => node.type === 'openPage')?.data as Record<string, unknown> | undefined)
    ?.targetUrl;
}

function inspectionFields(
  type: InspectionNodeKind,
  nodeId: string,
  nodeData: Record<string, unknown>,
  update: (partial: Record<string, unknown>) => void,
  workflow: WorkflowJSON,
  t: ReturnType<typeof useTranslation>['t']
) {
  return {
    openPage: (
      <BrowserPhaseFields
        type="openPage"
        data={nodeData}
        update={update}
        replaySteps={recordingCanvasPreview(workflow)}
      />
    ),
    signIn: (
      <BrowserPhaseFields
        type="signIn"
        data={{
          ...nodeData,
          targetUrl: browserTarget(workflow)
        }}
        update={update}
      />
    ),
    pageReady: <BrowserPhaseFields type="pageReady" data={nodeData} update={update} />,
    login: <span>{t('inspection.execution.error.LEGACY_WORKFLOW_REBUILD_REQUIRED')}</span>,
    start: <VariableNodeFields data={nodeData} update={update} />,
    stepGroup: <ReusableGroupFields data={nodeData} update={update} />,
    naturalCheck: <BrowserAssertionFields data={nodeData} update={update} nodeId={nodeId} workflow={workflow} />,
    language: (
      <>
        <ModelProfileField data={nodeData} update={update} capability="LANGUAGE" />
        <AssertionNodeFields data={nodeData} update={update} />
      </>
    ),
    readCheck: <ReadCheckNodeFields data={nodeData} update={update} />,
    forEach: <BatchNodeFields data={nodeData} update={update} />,
    childFlow: <ChildWorkflowField data={nodeData} update={update} />,
    save: <div>{t('inspection.workflow.saveHelp')}</div>,
    mail: <MailNodeFields data={nodeData} update={update} />,
    condition: <span>{t('inspection.allAssertionsPass')}</span>,
    report: <div className="inspection-flow__node-subtitle">{t('inspection.reportOnBranch')}</div>
  }[type];
}

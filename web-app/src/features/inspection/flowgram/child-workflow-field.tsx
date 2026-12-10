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
import { useClientContext, useWatchFormValues, type WorkflowNodeEntity } from '@flowgram.ai/free-layout-editor';
import { Alert, Select, Space } from 'antd';
import { useTranslation } from 'react-i18next';
import { useChildWorkflowVersion, useWorkflowList } from '../controller/use-workflow-queries';
import { childBindingChoice, replaceChildBinding, type ChildInput } from '../model/child-input-bindings';
import { NodeField } from './inspection-node-fields';
import { safeText, stopCanvasEvent } from './node-field-values';
import { variableNameValid, variableRows } from './workflow-materials';
import type { WorkflowDraft } from '../model/workflow-contract';

type Props = { data: Record<string, unknown>; update: (patch: Record<string, unknown>) => void };

export function ChildWorkflowField(props: Props) {
  const { document } = useClientContext();
  const session = document.getAllNodes().find(node => ['login', 'openPage'].includes(String(node.flowNodeType)));
  return session ? <ConnectedChildFields {...props} session={session} /> : <ChildFields {...props} variables={[]} />;
}

function ConnectedChildFields({ session, ...props }: Props & { session: WorkflowNodeEntity }) {
  const values = useWatchFormValues<Record<string, unknown>>(session) ?? {};
  const variables = variableRows(values)
    .filter(row => !row.valueType || row.valueType === 'TEXT')
    .map(row => row.name)
    .filter(variableNameValid);
  return <ChildFields {...props} variables={[...new Set(variables)]} />;
}

function ChildFields({ data, update, variables }: Props & { variables: string[] }) {
  const { t } = useTranslation();
  const reference = safeText(data.workflowRef);
  const workflows = useWorkflowList();
  const version = useChildWorkflowVersion(reference);
  const options = childVersionOptions(workflows.data ?? [], reference, version.data?.name);
  return (
    <Space
      direction="vertical"
      size={6}
      className="inspection-flow__node-fields"
      onMouseDown={stopCanvasEvent}
      onClick={stopCanvasEvent}
    >
      <NodeField label={t('inspection.workflow.childVersion')} required>
        {workflows.isError && <Alert type="error" message={t('inspection.loadFailed')} />}
        <Select
          aria-label={t('inspection.workflow.childVersion')}
          style={{ width: '100%' }}
          value={reference || undefined}
          onChange={workflowRef => update({ workflowRef, inputBindings: {} })}
          status={reference ? '' : 'error'}
          options={options}
          loading={workflows.isPending}
        />
      </NodeField>
      {reference && version.isPending && <span>{t('inspection.workflow.inputsLoading')}</span>}
      {version.isError && <Alert type="error" message={t('inspection.workflow.inputsUnavailable')} />}
      {version.data && (
        <ChildBindingFields
          {...{ data, update, variables }}
          inputs={version.data.inputs.filter(input => input.name !== data.itemInput)}
        />
      )}
    </Space>
  );
}

function childVersionOptions(workflows: WorkflowDraft[], reference: string, name?: string) {
  const options = workflows
    .filter(workflow => workflow.publishedVersion > 0)
    .map(workflow => ({
      value: `${workflow.id}@${workflow.publishedVersion}`,
      label: `${workflow.name} · v${workflow.publishedVersion}`
    }));
  if (reference && !options.some(option => option.value === reference)) {
    options.unshift({ value: reference, label: `${name ?? reference} · v${reference.split('@')[1]}` });
  }
  return options;
}

export function ChildBindingFields({
  data,
  update,
  variables,
  inputs
}: Props & { variables: string[]; inputs: ChildInput[] }) {
  const { t } = useTranslation();
  const bindings = data.inputBindings as Record<string, unknown> | undefined;
  return (
    <>
      <p className="inspection-flow__node-subtitle">
        {t(inputs.length ? 'inspection.workflow.inputsHint' : 'inspection.workflow.noPublicInputs')}
      </p>
      {inputs.map(input => {
        const { selected, options, unavailable } = childBindingChoice(bindings?.[input.name], variables);
        return (
          <NodeField key={input.name} label={`${input.name} · ${input.type}`} required={input.required}>
            <Select
              aria-label={input.name}
              style={{ width: '100%' }}
              value={selected}
              allowClear
              options={options}
              disabled={input.type !== 'string'}
              status={unavailable || (input.required && !selected) ? 'error' : ''}
              placeholder={t('inspection.workflow.selectParentVariable')}
              onChange={value => update({ inputBindings: replaceChildBinding(bindings, input.name, value?.slice(6)) })}
            />
            {unavailable && <span>{t('inspection.workflow.bindingUnavailable')}</span>}
            {input.type !== 'string' && <span>{t('inspection.workflow.bindingTypeUnsupported')}</span>}
          </NodeField>
        );
      })}
    </>
  );
}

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
import {
  getNodeForm,
  useClientContext,
  useWatchFormValues,
  type WorkflowNodeEntity
} from '@flowgram.ai/free-layout-editor';
import { Button, Input, Select, Space } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { OperationListFields } from './operation-list-fields';
import { safeText, stopCanvasEvent } from './node-field-values';
import { groupRows, type PlanGroup, type PlanOperation } from './workflow-materials';

type FieldsProps = { data: Record<string, unknown>; update: (patch: Record<string, unknown>) => void };

/** Reuse the session node's public FlowGram form; edits participate in document history. */
export function ReusableGroupFields(props: FieldsProps) {
  const { document } = useClientContext();
  const session = document.getAllNodes().find(node => ['login', 'openPage'].includes(String(node.flowNodeType)));
  return session ? <ConnectedGroupFields {...props} session={session} /> : <OperationListFields {...props} />;
}

function ConnectedGroupFields({ session, ...props }: FieldsProps & { session: WorkflowNodeEntity }) {
  const values = useWatchFormValues<Record<string, unknown>>(session) ?? {};
  const groups = groupRows(values);
  return (
    <GroupLibraryFields
      {...props}
      groups={groups}
      updateGroups={next => getNodeForm(session)?.setValueIn('editorGroups', next)}
    />
  );
}

type GroupProps = FieldsProps & { groups: PlanGroup[]; updateGroups: (groups: PlanGroup[]) => void };

export function GroupLibraryFields({ data, update, groups, updateGroups }: GroupProps) {
  const { t } = useTranslation();
  const { name, setName, selected, operations, select, publish } = useGroupEditor({
    data,
    update,
    groups,
    updateGroups
  });
  return (
    <Space
      direction="vertical"
      className="inspection-flow__node-fields"
      onMouseDown={stopCanvasEvent}
      onClick={stopCanvasEvent}
    >
      <Select
        aria-label={t('inspection.groups.source')}
        value={selected?.id ?? ''}
        onChange={select}
        options={[
          { value: '', label: t('inspection.groups.local') },
          ...groups.map(group => ({ value: group.id, label: group.name }))
        ]}
      />
      {selected ? (
        <SharedGroupName
          group={selected}
          update={name => updateGroups(groups.map(group => (group.id === selected.id ? { ...group, name } : group)))}
        />
      ) : null}
      <OperationListFields
        data={{ operations }}
        update={patch =>
          selected
            ? updateGroups(
                groups.map(group =>
                  group.id === selected.id ? { ...group, operations: patch.operations as PlanOperation[] } : group
                )
              )
            : update(patch)
        }
      />
      {!selected ? (
        <Space.Compact block>
          <Input
            aria-label={t('inspection.groups.name')}
            placeholder={t('inspection.groups.name')}
            value={name}
            maxLength={100}
            onChange={event => setName(event.target.value)}
          />
          <Button disabled={!name.trim() || groups.length >= 12 || !operations.length} onClick={publish}>
            {t('inspection.groups.publish')}
          </Button>
        </Space.Compact>
      ) : null}
    </Space>
  );
}

function useGroupEditor({ data, update, groups, updateGroups }: GroupProps) {
  const [name, setName] = useState('');
  const selected = data.resolvedGroupRef ? groups.find(group => group.id === data.groupRef) : undefined;
  const operations =
    selected?.operations ?? (Array.isArray(data.operations) ? (data.operations as PlanOperation[]) : []);
  const select = (id: string) => {
    const group = groups.find(item => item.id === id);
    update(
      group
        ? { groupRef: id, resolvedGroupRef: id, operations: [] }
        : { groupRef: `inline-${crypto.randomUUID()}`, resolvedGroupRef: '', operations: structuredClone(operations) }
    );
  };
  const publish = () => {
    if (!name.trim() || groups.length >= 12 || !operations.length) return;
    const id = `group-${crypto.randomUUID()}`;
    updateGroups([...groups, { id, name: name.trim(), operations: structuredClone(operations) }]);
    update({ groupRef: id, resolvedGroupRef: id, operations: [] });
    setName('');
  };
  return { name, setName, selected, operations, select, publish };
}

function SharedGroupName({ group, update }: { group: PlanGroup; update: (name: string) => void }) {
  const { t } = useTranslation();
  return (
    <>
      <Input
        aria-label={t('inspection.groups.name')}
        value={safeText(group.name)}
        maxLength={100}
        onChange={event => update(event.target.value)}
      />
      <span className="inspection-flow__node-subtitle">{t('inspection.groups.sharedHint')}</span>
    </>
  );
}

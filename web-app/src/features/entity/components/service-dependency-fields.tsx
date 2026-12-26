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

import { Button, Form, Input, List, Select } from 'antd';
import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import type { DependencyFormState, ServiceDependencyProps } from '../model/service-dependency';

export function DependencyFields({
  state,
  sourceEntityId,
  edge,
  chooseEnvironment
}: ServiceDependencyProps & { state: DependencyFormState }) {
  const { t } = useTranslation();
  const field = useId();
  const { environment, setEnvironment, target, setTarget, mode, setMode, canChoose, choices, write } = state;
  return (
    <Form layout="vertical" disabled={write.isPending}>
      {chooseEnvironment ? (
        <Form.Item label={t('entity.fields.environment')} htmlFor={field + '-env'}>
          <Input
            id={field + '-env'}
            value={environment}
            maxLength={128}
            onChange={e => setEnvironment(e.target.value)}
          />
        </Form.Item>
      ) : (
        <p>
          {t('entity.fields.environment')} · {environment || t('catalogDependency.unspecified')}
        </p>
      )}
      {edge && (
        <Form.Item label={t('catalogDependency.action')} htmlFor={field + '-mode'}>
          <Select
            id={field + '-mode'}
            value={mode}
            onChange={setMode}
            options={(['ignore', 'retarget'] as const).map(value => ({
              value,
              label: t('catalogDependency.' + value)
            }))}
          />
        </Form.Item>
      )}
      {canChoose && (
        <Form.Item label={t('serviceAssignment.target')} htmlFor={field + '-target'}>
          <Select
            id={field + '-target'}
            value={target}
            onChange={setTarget}
            showSearch
            onSearch={choices.search}
            filterOption={false}
            loading={choices.loading}
            options={choices.options.filter(option => option.value !== sourceEntityId)}
          />
        </Form.Item>
      )}
    </Form>
  );
}

export function DecisionList({ state, sourceName }: { state: DependencyFormState; sourceName: string }) {
  const { t } = useTranslation();
  const { read, write } = state;
  if (!read.data?.length) return null;
  return (
    <List
      size="small"
      header={t('catalogDependency.decisions')}
      dataSource={read.data ?? []}
      renderItem={row => (
        <List.Item
          actions={[
            <Button
              size="small"
              key="restore"
              loading={write.isPending && write.variables?.id === row.id}
              disabled={write.isPending}
              onClick={() => write.mutate({ mode: 'restore', id: row.id, revision: row.revision })}
            >
              {t(row.mode === 'declare' ? 'catalogDependency.remove' : 'catalogDependency.restore')}
            </Button>
          ]}
        >
          <span>
            {t('catalogDependency.state.' + row.mode)} ·{' '}
            {row.mode === 'declare'
              ? sourceName + ' → ' + (row.targetName || row.peerName || row.targetEntityId || row.id)
              : [row.peerName, row.targetName].filter(Boolean).join(' → ') || row.id}
          </span>
        </List.Item>
      )}
    />
  );
}

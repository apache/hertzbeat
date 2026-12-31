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

import { Form, Input, Select } from 'antd';
import { useTranslation } from 'react-i18next';

import formLayout from '@/shared/operational-page/operational-form.module.css';
import { entityCriticalities } from '../model/entity-editor-contract';
import { entityEditorIncludesField } from '../model/entity-editor-model';
import { AttributeLabel, SuggestionInput, type EntityFieldProps } from './entity-editor-fields';

export function EntityDeploymentFields({ suggestions, linkedService, catalogOnly }: EntityFieldProps) {
  const { t } = useTranslation();
  const label = t('entity.editor.fields.environment');
  return (
    <div className={formLayout.fields}>
      <SuggestionInput
        field="environment"
        values={suggestions?.environments}
        label={
          linkedService || catalogOnly ? (
            label
          ) : (
            <AttributeLabel label={label} attribute="deployment.environment.name" />
          )
        }
      />
    </div>
  );
}

export function EntityManagementFields({ type, stored, suggestions, linkedService }: EntityFieldProps) {
  const { t } = useTranslation();
  return (
    <div className={formLayout.fields}>
      <CatalogIdentityFields type={type} stored={stored} suggestions={suggestions} linkedService={linkedService} />
      <Form.Item name="displayName" label={t('entity.editor.fields.displayName')}>
        <Input />
      </Form.Item>
      <SuggestionInput field="owner" values={suggestions?.owners} />
      <SuggestionInput field="system" values={suggestions?.systems} />
      {entityEditorIncludesField(type, 'lifecycle', stored) && (
        <SuggestionInput field="lifecycle" values={suggestions?.lifecycles} />
      )}
      {entityEditorIncludesField(type, 'tier', stored) && <SuggestionInput field="tier" values={suggestions?.tiers} />}
      <Form.Item name="criticality" label={t('entity.editor.fields.criticality')}>
        <Select
          allowClear
          options={entityCriticalities.map(value => ({ value, label: t(`entity.editor.criticalities.${value}`) }))}
        />
      </Form.Item>
      <Form.Item name="runbook" label={t('entity.editor.fields.runbook')} className={formLayout.full ?? ''}>
        <Input />
      </Form.Item>
      <Form.Item name="description" label={t('entity.editor.fields.description')} className={formLayout.full ?? ''}>
        <Input.TextArea rows={3} />
      </Form.Item>
    </div>
  );
}

export function EntityClassificationFields({ invalidLabels }: { invalidLabels: boolean }) {
  const { t } = useTranslation();
  return (
    <div className={formLayout.fields}>
      <Form.Item name="tags" label={t('entity.editor.fields.tags')} extra={t('entity.editor.tagFormat')}>
        <Input placeholder="commerce, checkout" />
      </Form.Item>
      <Form.Item
        name="labels"
        label={t('entity.editor.fields.labels')}
        extra={invalidLabels ? undefined : t('entity.editor.labelFormat')}
        className={formLayout.full ?? ''}
      >
        <Input.TextArea rows={2} placeholder="team=commerce" />
      </Form.Item>
    </div>
  );
}

function CatalogIdentityFields({ type, stored, suggestions, linkedService }: EntityFieldProps) {
  const { t } = useTranslation();
  return (
    <>
      {linkedService && (
        <Form.Item name="name" label={t('entity.editor.catalogName')} required>
          <Input />
        </Form.Item>
      )}
      {(linkedService || type !== 'service') && entityEditorIncludesField(type, 'namespace', stored) && (
        <SuggestionInput
          field="namespace"
          values={suggestions?.namespaces}
          label={t('entity.editor.catalogNamespace')}
        />
      )}
    </>
  );
}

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

import { AutoComplete, Form, Input, Select } from 'antd';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import formLayout from '@/shared/operational-page/operational-form.module.css';
import {
  entityTypes,
  type EntityCatalogSuggestions,
  type EntityEditorDraft,
  type LinkedServiceIdentity
} from '../model/entity-editor-contract';

export type EntityFieldProps = {
  type: string;
  suggestions: EntityCatalogSuggestions | undefined;
  stored?: EntityEditorDraft | undefined;
  catalogOnly?: boolean | undefined;
  linkedService?: LinkedServiceIdentity | undefined;
};

const nameFields: Record<(typeof entityTypes)[number], { example: string; attribute?: string }> = {
  service: { example: 'checkout', attribute: 'service.name' },
  host: { example: 'shop-node-01', attribute: 'host.name' },
  device: { example: 'edge-01', attribute: 'host.name' },
  queue: { example: 'orders.created', attribute: 'messaging.destination.name' },
  system: { example: 'astronomy-shop' },
  database: { example: 'orders-db' },
  middleware: { example: 'shop-broker' },
  api: { example: 'checkout-api' },
  endpoint: { example: 'https://shop.example/checkout' },
  k8s_workload: { example: 'checkout-worker' }
};

export function AttributeLabel({ label, attribute }: { label: string; attribute: string }) {
  return (
    <span>
      {label}{' '}
      <span className={formLayout.attribute}>
        · <code>{attribute}</code>
      </span>
    </span>
  );
}

export function EntityEditorCoreFields({ type, suggestions, linkedService, catalogOnly }: EntityFieldProps) {
  const { t } = useTranslation();
  return (
    <div className={formLayout.fields}>
      <Form.Item name="type" label={t('entity.editor.fields.type')} required>
        <Select options={entityTypes.map(value => ({ value, label: t(`entity.editor.types.${value}`) }))} />
      </Form.Item>
      {linkedService ? (
        <LinkedServiceFields identity={linkedService} />
      ) : (
        <>
          <EntityNameField type={type} catalogOnly={catalogOnly} />
          {type === 'service' && (
            <SuggestionInput
              field="namespace"
              values={suggestions?.namespaces}
              placeholder={t('entity.editor.namespacePlaceholder')}
              label={
                catalogOnly ? (
                  t('entity.editor.catalogNamespace')
                ) : (
                  <AttributeLabel label={t('entity.editor.serviceNamespace')} attribute="service.namespace" />
                )
              }
            />
          )}
        </>
      )}
    </div>
  );
}

function EntityNameField({ type, catalogOnly }: Pick<EntityFieldProps, 'type' | 'catalogOnly'>) {
  const { t } = useTranslation();
  const kind = entityTypes.find(value => value === type);
  const spec = kind && !catalogOnly ? nameFields[kind] : undefined;
  const nameKey = kind ? `entity.editor.names.${kind}` : 'entity.editor.fields.name';
  const name = t(catalogOnly ? 'entity.editor.catalogName' : nameKey);
  return (
    <Form.Item
      name="name"
      label={spec?.attribute ? <AttributeLabel label={name} attribute={spec.attribute} /> : name}
      extra={spec?.attribute === 'service.name' ? t('entity.editor.identityHint') : undefined}
      required
    >
      <Input placeholder={spec?.example} />
    </Form.Item>
  );
}

function LinkedServiceFields({ identity }: { identity: LinkedServiceIdentity }) {
  const { t } = useTranslation();
  return (
    <>
      <Form.Item
        htmlFor="resource-reported-name"
        label={<AttributeLabel label={t('entity.editor.names.service')} attribute="service.name" />}
      >
        <Input
          id="resource-reported-name"
          readOnly
          variant="filled"
          value={identity.name ?? ''}
          placeholder={t('entity.editor.notReported')}
        />
      </Form.Item>
      <Form.Item
        htmlFor="resource-reported-namespace"
        label={<AttributeLabel label={t('entity.editor.serviceNamespace')} attribute="service.namespace" />}
      >
        <Input
          id="resource-reported-namespace"
          readOnly
          variant="filled"
          value={identity.namespace ?? ''}
          placeholder={t('entity.editor.notReported')}
        />
      </Form.Item>
    </>
  );
}

export function SuggestionInput({
  field,
  values,
  label,
  placeholder
}: {
  field: 'namespace' | 'environment' | 'owner' | 'system' | 'lifecycle' | 'tier';
  values: string[] | undefined;
  label?: ReactNode;
  placeholder?: string;
}) {
  const { t } = useTranslation();
  return (
    <Form.Item name={field} label={label ?? t(`entity.editor.fields.${field}`)}>
      <AutoComplete placeholder={placeholder} options={(values ?? []).map(value => ({ value }))} />
    </Form.Item>
  );
}

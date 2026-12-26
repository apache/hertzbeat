/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { Button, Flex, Form, Input, Select } from 'antd';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  catalogPath,
  editFacet,
  facetKinds,
  facetTypes,
  readFacetDraft,
  type FacetDefinition,
  type FacetDraft
} from '../model/log-facet-catalog';

type FormProps = {
  original?: FacetDefinition | undefined;
  observed: string[];
  existing: FacetDefinition[];
  busy: boolean;
  onSave: (definition: FacetDefinition) => void;
  onCancel: () => void;
};
export function LogFacetDefinitionForm(props: FormProps) {
  const { t } = useTranslation();
  const id = useId();
  const [draft, setDraft] = useState(() => editFacet(props.original));
  const update = (patch: Partial<FacetDraft>) => setDraft({ ...draft, ...patch });
  const definition = readFacetDraft(draft);
  const duplicate = !props.original && props.existing.some(d => d.field === definition?.field);
  return (
    <Form layout="vertical" onFinish={() => definition && !duplicate && props.onSave(definition)}>
      <Form.Item label={t('explore.logFacetCatalog.field')} htmlFor={id + 'field'} required>
        <Input
          autoFocus={!props.original}
          id={id + 'field'}
          list={id + 'paths'}
          value={draft.field}
          disabled={Boolean(props.original)}
          maxLength={266}
          placeholder="@http.status_code"
          onChange={e => update({ field: e.target.value })}
        />
        <ObservedPaths id={id + 'paths'} observed={props.observed} />
      </Form.Item>
      <Form.Item label={t('explore.logFacetCatalog.label')} htmlFor={id + 'label'} required>
        <Input
          autoFocus={Boolean(props.original)}
          id={id + 'label'}
          maxLength={80}
          value={draft.label}
          onChange={e => update({ label: e.target.value })}
        />
      </Form.Item>
      <Form.Item label={t('explore.logFacetCatalog.group')} htmlFor={id + 'group'} required>
        <Input id={id + 'group'} maxLength={80} value={draft.group} onChange={e => update({ group: e.target.value })} />
      </Form.Item>
      <FacetTypeSelect id={id} draft={draft} update={update} />
      <Form.Item
        label={t('explore.logFacetCatalog.sources')}
        htmlFor={id + 'sources'}
        extra={t('explore.logFacetCatalog.aliasHelp')}
      >
        <Input
          id={id + 'sources'}
          value={draft.sources}
          placeholder="@client_ip, resource.remote_address"
          onChange={e => update({ sources: e.target.value })}
        />
      </Form.Item>
      <Flex gap="small">
        <Button onClick={props.onCancel} disabled={props.busy}>
          {t('common.cancel')}
        </Button>
        <Button htmlType="submit" type="primary" loading={props.busy} disabled={!definition || duplicate}>
          {t('common.save')}
        </Button>
      </Flex>
    </Form>
  );
}

function FacetTypeSelect({
  id,
  draft,
  update
}: {
  id: string;
  draft: FacetDraft;
  update: (value: Partial<FacetDraft>) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      {' '}
      <Form.Item label={t('explore.logFacetCatalog.kind')} htmlFor={id + 'kind'}>
        <Select
          id={id + 'kind'}
          value={draft.kind}
          options={facetKinds.map(value => ({ value, label: t('explore.logFacetCatalog.' + value) }))}
          onChange={kind =>
            update({
              kind,
              type: kind === 'measure' && !['integer', 'double'].includes(draft.type) ? 'double' : draft.type
            })
          }
        />
      </Form.Item>
      <Form.Item label={t('explore.logFacetCatalog.type')} htmlFor={id + 'type'}>
        <Select
          id={id + 'type'}
          value={draft.type}
          options={facetTypes
            .filter(value => draft.kind !== 'measure' || ['integer', 'double'].includes(value))
            .map(value => ({ value, label: t('explore.logFacetCatalog.' + value) }))}
          onChange={type => update({ type })}
        />
      </Form.Item>
    </>
  );
}

function ObservedPaths({ id, observed }: { id: string; observed: string[] }) {
  return (
    <datalist id={id}>
      {observed.map(field => (
        <option key={field} value={catalogPath(field)} />
      ))}
    </datalist>
  );
}

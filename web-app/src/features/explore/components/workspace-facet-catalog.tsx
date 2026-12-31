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

import { SettingOutlined } from '@ant-design/icons';
import { Button, Flex, List, Modal, Popconfirm, Spin, Tooltip } from 'antd';
import { useTranslation } from 'react-i18next';
import { catalogPath, type FacetDefinition, type WorkspaceFacetCatalog } from '../model/log-facet-catalog';
import { LogFacetDefinitionForm } from './log-facet-definition-form';

type CatalogState = {
  data: WorkspaceFacetCatalog | undefined;
  failed: boolean;
  open: boolean;
  edit: { base: WorkspaceFacetCatalog; original?: FacetDefinition | undefined } | undefined;
  busy: boolean;
  error: string | undefined;
  show: () => void;
  close: () => void;
  reload: () => void;
  cancel: () => void;
  begin: (original?: FacetDefinition) => void;
  apply: (value?: FacetDefinition) => void;
};
type CatalogProps = {
  state: CatalogState;
  observed: string[];
  visibility: { hidden: string[]; show: (field: string) => void } | undefined;
};

export function WorkspaceFacetCatalog({ state, observed, visibility }: CatalogProps) {
  const { t } = useTranslation();
  const title = t('explore.logFacetCatalog.title');
  return (
    <>
      <Tooltip title={title} trigger={['hover', 'focus']}>
        <Button type="text" aria-label={title} icon={<SettingOutlined aria-hidden />} onClick={state.show} />
      </Tooltip>
      <Modal title={title} open={state.open} onCancel={state.close} footer={null} destroyOnHidden>
        {state.failed || state.error ? (
          <p role="alert">
            {t(state.error === 'changed' ? 'explore.logFacetCatalog.changed' : 'explore.logFacetCatalog.failed')}{' '}
            <Button size="small" onClick={state.reload}>
              {t('common.refresh')}
            </Button>
          </p>
        ) : null}
        {state.edit ? (
          <>
            <LogFacetDefinitionForm
              original={state.edit.original}
              existing={state.edit.base.definitions}
              observed={observed}
              busy={state.busy}
              onSave={state.apply}
              onCancel={state.cancel}
            />
            {state.edit.original && <DeleteFacet disabled={state.busy} onDelete={() => state.apply()} />}
          </>
        ) : (
          <>
            {state.data ? <FacetDirectory data={state.data} begin={state.begin} /> : !state.failed && <Spin />}
            {visibility && visibility.hidden.length > 0 && (
              <section aria-label={t('explore.logFacetCatalog.hidden')}>
                <h4>{t('explore.logFacetCatalog.hidden')}</h4>
                {visibility.hidden.map(field => (
                  <Button key={field} type="link" onClick={() => visibility.show(field)}>
                    {t('explore.logFacetCatalog.show', { field: catalogPath(field) })}
                  </Button>
                ))}
              </section>
            )}
          </>
        )}
      </Modal>
    </>
  );
}
function FacetDirectory({ data, begin }: { data: WorkspaceFacetCatalog; begin: (original?: FacetDefinition) => void }) {
  const { t } = useTranslation();
  return (
    <>
      {data.editable && (
        <Button autoFocus onClick={() => begin()}>
          {t('explore.logFacetCatalog.create')}
        </Button>
      )}
      <List
        dataSource={data.definitions}
        locale={{ emptyText: t('explore.logFacetCatalog.empty') }}
        renderItem={definition => (
          <List.Item
            actions={
              data.editable
                ? [
                    <Button
                      type="link"
                      key="edit"
                      onClick={() => begin(definition)}
                      aria-label={t('explore.logFacetCatalog.edit', { field: definition.label })}
                    >
                      {t('common.edit')}
                    </Button>
                  ]
                : []
            }
          >
            <Flex vertical>
              <strong>{definition.label}</strong>
              <span>
                {catalogPath(definition.field)} · {definition.group} · {t('explore.logFacetCatalog.' + definition.kind)}{' '}
                · {t('explore.logFacetCatalog.' + definition.type)}
              </span>
              {definition.sources.length > 0 && (
                <span>
                  {t('explore.logFacetCatalog.sources')} · {definition.sources.map(catalogPath).join(', ')}
                </span>
              )}
            </Flex>
          </List.Item>
        )}
      />
    </>
  );
}

function DeleteFacet({ disabled, onDelete }: { disabled: boolean; onDelete: () => void }) {
  const { t } = useTranslation();
  return (
    <Popconfirm
      title={t('explore.logFacetCatalog.deleteConfirm')}
      onConfirm={onDelete}
      okText={t('common.delete')}
      cancelText={t('common.cancel')}
    >
      <Button type="link" danger disabled={disabled}>
        {t('common.delete')}
      </Button>
    </Popconfirm>
  );
}

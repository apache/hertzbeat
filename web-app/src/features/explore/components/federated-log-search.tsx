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

import { Button, Checkbox, Input, Space } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ExternalLogQuery } from '../model/federated-log';
import styles from './federated-log-search.module.css';

type Filters = Pick<ExternalLogQuery, 'ids' | 'service' | 'status'>;

export function FederatedLogSearchFields({
  sources,
  busy,
  reset,
  submit
}: {
  sources: string[];
  busy: boolean;
  reset: () => void;
  submit: (filters: Filters) => void;
}) {
  const { t } = useTranslation();
  const [filters, setFilters] = useState<Filters>({ ids: [], service: '', status: '' });
  const change = (patch: Partial<Filters>) => {
    reset();
    setFilters(current => ({ ...current, ...patch }));
  };
  return (
    <form
      onSubmit={event => {
        event.preventDefault();
        if (filters.ids.length && !busy) submit(filters);
      }}
    >
      <fieldset>
        <legend>{t('logFederation.sources')}</legend>
        <Checkbox.Group
          options={sources.map(id => ({
            label: id,
            value: id,
            disabled: !filters.ids.includes(id) && filters.ids.length === 4
          }))}
          value={filters.ids}
          onChange={values => change({ ids: values.map(String) })}
        />
      </fieldset>
      <Space wrap align="end">
        <label className={styles.field}>
          {t('logFederation.service')}
          <Input value={filters.service} maxLength={256} onChange={event => change({ service: event.target.value })} />
        </label>
        <label className={styles.field}>
          {t('logFederation.status')}
          <Input value={filters.status} maxLength={256} onChange={event => change({ status: event.target.value })} />
        </label>
        <Button
          type="primary"
          htmlType="submit"
          aria-label={t('logFederation.search')}
          aria-busy={busy}
          disabled={!filters.ids.length}
          aria-disabled={busy || undefined}
          loading={busy}
        >
          {t('logFederation.search')}
        </Button>
      </Space>
    </form>
  );
}

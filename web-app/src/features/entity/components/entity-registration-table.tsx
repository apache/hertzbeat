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

import { Table } from 'antd';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { buildObservedRecordPath } from '@/shared/navigation/catalog-deployment';
import {
  excludedRegistrationKeys,
  outcomeFor,
  registrationRowKey,
  type RegistrationDialogView,
  type RegistrationEntry,
  type RegistrationResult
} from '../model/entity-registration-model';
import { RegistrationStatusTag } from './entity-registration-status-tag';
import styles from './entity-registration.module.css';

export function RegistrationTable({ view }: { view: RegistrationDialogView }) {
  const { t } = useTranslation();
  const selectionEnabled = (row: RegistrationEntry) =>
    view.review.eligible.includes(row) && !view.review.selectionLocked && !view.applyPending;
  return (
    <Table<RegistrationEntry>
      size="small"
      dataSource={view.rows}
      loading={view.previewPending}
      rowKey={row => registrationRowKey(row.service)}
      pagination={{ pageSize: 10, hideOnSinglePage: true, showSizeChanger: false }}
      scroll={{ x: 500 }}
      rowSelection={{
        selectedRowKeys: view.review.selectedKeys,
        preserveSelectedRowKeys: true,
        getCheckboxProps: row => ({ disabled: !selectionEnabled(row) }),
        onChange: keys => view.setExcluded(excludedRegistrationKeys(view.review.eligible, keys))
      }}
      columns={[
        {
          title: t('entity.fields.name'),
          render: (_, row) => <RegistrationName view={view} row={row} />
        },
        { title: t('services.namespace'), render: (_, row) => row.service.serviceNamespace || '—' },
        { title: t('entity.fields.environment'), render: (_, row) => row.service.environment || '—' },
        {
          title: t('entityRegistration.monitors'),
          render: (_, row) => row.monitors.map(monitor => monitor.name).join(', ') || '—'
        },
        {
          title: t('entity.catalog.registration'),
          render: (_, row) => <RegistrationStatusCell row={row} outcome={outcomeFor(view.outcomes, row)} />
        }
      ]}
    />
  );
}

function RegistrationName({ view, row }: { view: RegistrationDialogView; row: RegistrationEntry }) {
  const outcome = outcomeFor(view.outcomes, row);
  const target = outcome?.entityId ?? row.entityId;
  return target ? (
    <Link
      to={buildObservedRecordPath(target, {
        ...row.service,
        start: view.scope.start,
        end: view.scope.end,
        timeZone: view.timeZone
      })}
    >
      {row.service.serviceName}
    </Link>
  ) : (
    row.service.serviceName
  );
}

function RegistrationStatusCell({ row, outcome }: { row: RegistrationEntry; outcome: RegistrationResult | undefined }) {
  const { t } = useTranslation();
  const status = outcome?.status ?? row.status;
  return (
    <div className={styles.status}>
      <RegistrationStatusTag status={status} />
      {row.monitorConflicts > 0 && (
        <span className={styles.conflict}>
          {t('entityRegistration.monitorConflicts', { count: row.monitorConflicts })}
        </span>
      )}
      {row.status === 'ignored' && <span className={styles.statusDetail}>{t('entityRegistration.ignoredHint')}</span>}
    </div>
  );
}

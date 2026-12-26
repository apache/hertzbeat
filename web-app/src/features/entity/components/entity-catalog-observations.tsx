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

import { Button, Table } from 'antd';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import { ServiceHealthStatus } from '@/shared/service-catalog/service-health-status';
import { OperationalSection, OperationalStatePanel } from '@/shared/operational-page';
import type { CatalogObservationView } from '../model/entity-catalog-observations';
import { EntityRegistration } from './entity-registration';
import { RegistrationStatusTag } from './entity-registration-status-tag';

type Row = CatalogObservationView['rows'][number];

export function EntityCatalogObservations({ view }: { view: CatalogObservationView }) {
  const { t } = useTranslation();
  return (
    <OperationalSection
      title={t('entity.catalog.observed')}
      description={view.timeLabel ? t('entity.catalog.observationTime') + ' · ' + view.timeLabel : undefined}
      actions={view.registration ? <EntityRegistration registration={view.registration} /> : null}
    >
      {view.kind === 'ready' && view.total > 0 ? <ObservationTable view={view} /> : <ObservationMessage view={view} />}
    </OperationalSection>
  );
}

function ObservationMessage({ view }: { view: CatalogObservationView }) {
  const { t } = useTranslation();
  const messages = {
    ready: ['no-match', 'entity.catalog.observedEmpty'],
    loading: ['loading', 'entity.loading'],
    permission: ['permission', 'common.permission.roleRequiredDescription'],
    invalid: ['error', 'services.invalidWindow'],
    unavailable: ['unavailable', 'common.unavailable'],
    scope_too_large: ['unsupported', 'services.scopeTooLarge'],
    error: ['error', 'common.routeError.description']
  } as const;
  const [kind, label] = messages[view.kind];
  return (
    <OperationalStatePanel
      kind={kind}
      title={t(label)}
      presentation="quiet"
      action={view.kind === 'invalid' ? <Button onClick={view.reset}>{t('common.reset')}</Button> : null}
    />
  );
}

function ObservationTable({ view }: { view: CatalogObservationView }) {
  const { t } = useTranslation();
  return (
    <Table<Row>
      size="small"
      scroll={{ x: 810 }}
      dataSource={view.rows}
      pagination={{
        current: view.pageIndex + 1,
        pageSize: 10,
        total: view.total,
        showSizeChanger: false,
        hideOnSinglePage: true,
        onChange: view.changePage
      }}
      columns={[
        {
          title: t('entity.fields.name'),
          render: (_, row) => (
            <Link state={{ catalogReturn: view.returnTo }} to={row.path}>
              {row.serviceName}
            </Link>
          )
        },
        { title: t('services.namespace'), render: (_, row) => row.serviceNamespace || '—' },
        { title: t('entity.fields.environment'), render: (_, row) => row.environment || '—' },
        {
          title: t('entity.catalog.signals'),
          render: (_, row) => row.signals.map(signal => t('entity.signals.sections.' + signal)).join(' · ') || '—'
        },
        { title: t('serviceMap.health'), render: (_, row) => <ObservationHealth row={row} returnTo={view.returnTo} /> },
        {
          title: t('entityRegistration.status'),
          render: (_, row) => <RegistrationStatusTag status={row.status} title={t(statusHint(row))} />
        }
      ]}
    />
  );
}

function statusHint({ status }: Row) {
  if (status === 'conflict') return 'entity.catalog.registrationConflictHint';
  if (status === 'detached') return 'entityRegistration.detachedHint';
  return status === 'registered' ? 'entity.catalog.registered' : 'entity.catalog.pendingRegistration';
}

function ObservationHealth({ row, returnTo }: { row: Row; returnTo: string }) {
  const { t } = useTranslation();
  return (
    <ServiceHealthStatus evidence={row.profile} timeZone={row.timeZone}>
      {row.status === 'registered' ? (
        <Link to={row.path + '#entity-monitors'}>{t('entity.sections.monitors')}</Link>
      ) : (
        <Link state={{ catalogReturn: returnTo }} to={row.path}>
          {t('services.viewRegistration')}
        </Link>
      )}
    </ServiceHealthStatus>
  );
}

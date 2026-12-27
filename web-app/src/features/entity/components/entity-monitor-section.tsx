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

import { useEffect } from 'react';
import { focusEntityDetailChapter } from './entity-detail-focus';
import { createPath, Link, useLocation, useHref, useLinkClickHandler } from 'react-router-dom';
import { buildMonitorRoutePath, monitorStatusColor, monitorStatusKey } from '@/features/monitor';
import { Button, Input, List, Pagination, Select, Space, Tag, Typography } from 'antd';
import { useTranslation } from 'react-i18next';

import { OperationalCommandBar, OperationalSection, OperationalStatePanel } from '@/shared/operational-page';

import type { EntityMonitorQuery } from '../model/entity-contract';
import type { EntityDetailEvidence, EntityMonitorViewState } from '../model/entity-view-model';
import { entityMonitorStatuses } from '../model/entity-monitor-query';
import { EntityDetailSection } from './entity-detail-navigation';

type Detail = Extract<EntityDetailEvidence, { kind: 'ready' }>['detail'];
type MonitorActions = {
  changeMonitorPage: (pageIndex: number) => void;
  changeMonitorFilters: (filters: Pick<EntityMonitorQuery, 'status' | 'app'>) => void;
  refreshMonitors: () => void;
};

export function EntityMonitorSection({ state, actions }: { state: EntityMonitorViewState; actions: MonitorActions }) {
  const { t } = useTranslation();
  const { hash } = useLocation();
  useEffect(() => {
    if (hash === '#entity-monitors') focusEntityDetailChapter('entity-monitors');
  }, [hash]);
  return (
    <EntityDetailSection id="entity-monitors" label={t('entity.sections.monitors')}>
      <OperationalSection
        title={t('entity.sections.monitors')}
        actions={state.createPath && <CreateMonitorLink to={state.createPath} />}
      >
        <OperationalCommandBar
          primary={
            <Space wrap>
              <Input.Search
                key={state.query.app ?? ''}
                defaultValue={state.query.app}
                allowClear
                aria-label={t('entity.monitors.app')}
                placeholder={t('entity.monitors.app')}
                onSearch={app =>
                  actions.changeMonitorFilters({
                    ...(state.query.status === undefined ? {} : { status: state.query.status }),
                    ...(app ? { app } : {})
                  })
                }
              />
              <Select
                aria-label={t('monitor.status.label')}
                value={state.query.status ?? 'all'}
                onChange={(status: number | 'all') =>
                  actions.changeMonitorFilters({
                    ...(status === 'all' ? {} : { status }),
                    ...(state.query.app ? { app: state.query.app } : {})
                  })
                }
                options={monitorStatusOptions(t)}
              />
              <Button onClick={() => actions.changeMonitorFilters({})}>{t('entity.monitors.reset')}</Button>
            </Space>
          }
          secondary={
            <Button disabled={state.refreshing} loading={state.refreshing} onClick={actions.refreshMonitors}>
              {t('common.refresh')}
            </Button>
          }
        />
        <MonitorEvidence state={state} changePage={actions.changeMonitorPage} />
      </OperationalSection>
    </EntityDetailSection>
  );
}

function monitorStatusOptions(t: (key: string) => string): { value: number | 'all'; label: string }[] {
  return [
    { value: 'all', label: t('monitor.status.all') },
    ...entityMonitorStatuses.map(value => ({ value, label: t(monitorStatusKey(value)) }))
  ];
}

function CreateMonitorLink({ to }: { to: string }) {
  const { t } = useTranslation();
  const href = useHref(to);
  const onClick = useLinkClickHandler(to);
  return (
    <Button href={href} onClick={onClick}>
      {t('catalogMonitor.create')}
    </Button>
  );
}

function MonitorEvidence({
  state,
  changePage
}: {
  state: EntityMonitorViewState;
  changePage: (pageIndex: number) => void;
}) {
  const { t } = useTranslation();
  const returnTo = createPath({ ...useLocation(), hash: '#entity-monitors' });
  const evidence = state.evidence;
  if (evidence.kind === 'loading') return <OperationalStatePanel kind="loading" title={t('entity.monitors.loading')} />;
  if (evidence.kind === 'empty') return <OperationalStatePanel kind="empty" title={t('entity.missing.monitors')} />;
  if (evidence.kind === 'permission')
    return <OperationalStatePanel kind="permission" title={t('common.permission.roleRequiredDescription')} />;
  if (evidence.kind === 'unavailable')
    return <OperationalStatePanel kind="unavailable" title={t('common.unavailable')} />;
  if (evidence.kind === 'error')
    return <OperationalStatePanel kind="error" title={t('common.routeError.description')} />;
  const start = state.query.pageIndex * state.query.pageSize + 1;
  const end = Math.min(start + evidence.records.length - 1, evidence.total);
  return (
    <>
      <List
        size="small"
        dataSource={evidence.records}
        renderItem={item => <MonitorRow item={item} returnTo={returnTo} />}
      />
      <Space>
        <Typography.Text>{t('entity.monitors.range', { start, end, total: evidence.total })}</Typography.Text>
        <Pagination
          current={state.query.pageIndex + 1}
          pageSize={state.query.pageSize}
          showSizeChanger={false}
          total={evidence.total}
          onChange={page => changePage(page - 1)}
        />
      </Space>
    </>
  );
}

function MonitorRow({ item, returnTo }: { item: Detail['monitorPreview']['items'][number]; returnTo: string }) {
  const { t } = useTranslation();
  return (
    <List.Item>
      <Space wrap>
        <Link to={buildMonitorRoutePath(item.id, 'view', returnTo)}>{item.name}</Link>
        <Tag>{item.app}</Tag>
        <Tag color={monitorStatusColor(item.status)}>{t(monitorStatusKey(item.status))}</Tag>
        <span>{item.instance || '—'}</span>
      </Space>
    </List.Item>
  );
}

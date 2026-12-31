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

import { ClearOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { Alert, Button, Input, Select, Spin, Tooltip } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { OperationalCommandBar } from '@/shared/operational-page';

import { monitorStatusFilters, type MonitorQuery } from '../model/monitor-contract';
import { hasMonitorFilters } from '../model/monitor-query';
import type { MonitorAppsEvidence, MonitorListViewActions } from '../model/monitor-list-model';

import styles from './monitor-list.module.css';

type MonitorListToolbarActions = Pick<
  MonitorListViewActions,
  | 'setSearch'
  | 'setLabels'
  | 'clearFilter'
  | 'clearFilters'
  | 'submitSearch'
  | 'submitFilters'
  | 'changeApp'
  | 'changeStatus'
  | 'refresh'
>;

type MonitorListToolbarProps = {
  query: MonitorQuery;
  draft: { search: string; labels: string };
  apps: MonitorAppsEvidence;
  disabled: boolean;
  refreshing: boolean;
  actions: MonitorListToolbarActions;
};

export function MonitorListToolbar(props: MonitorListToolbarProps) {
  return (
    <OperationalCommandBar
      role="search"
      primary={
        <div className={styles.filterFields}>
          <MonitorFilterFields {...props} />
        </div>
      }
      secondary={<MonitorFilterActions {...props} />}
    />
  );
}

function MonitorFilterFields({ query, draft, apps, disabled, actions }: Omit<MonitorListToolbarProps, 'refreshing'>) {
  const { t } = useTranslation();
  return (
    <>
      <Input
        prefix={<SearchOutlined aria-hidden />}
        value={draft.search}
        allowClear
        disabled={disabled}
        aria-label={t('monitor.search')}
        placeholder={t('monitor.search')}
        onChange={event => actions.setSearch(event.target.value)}
        onClear={() => actions.clearFilter('search')}
        onPressEnter={actions.submitSearch}
      />
      <AppFilter evidence={apps} value={query.app} change={actions.changeApp} disabled={disabled} />
      <Select
        aria-label={t('monitor.status.label')}
        disabled={disabled}
        value={query.status}
        onChange={actions.changeStatus}
        options={[
          { value: monitorStatusFilters.all, label: t('monitor.status.all') },
          { value: monitorStatusFilters.available, label: t('monitor.status.available') },
          { value: monitorStatusFilters.unavailable, label: t('monitor.status.unavailable') },
          { value: monitorStatusFilters.pending, label: t('monitor.status.pending') },
          { value: monitorStatusFilters.paused, label: t('monitor.status.paused') }
        ]}
      />
      <Input
        value={draft.labels}
        allowClear
        disabled={disabled}
        aria-label={t('labels.filter')}
        placeholder={t('labels.filter')}
        onChange={event => actions.setLabels(event.target.value)}
        onClear={() => actions.clearFilter('labels')}
        onPressEnter={actions.submitFilters}
      />
    </>
  );
}

function MonitorFilterActions({ disabled, refreshing, query, draft, actions }: MonitorListToolbarProps) {
  const { t } = useTranslation();
  const canClear = !disabled && Boolean(hasMonitorFilters(query) || draft.search || draft.labels);
  const [clearHintOpen, setClearHintOpen] = useState(false);
  return (
    <div className={styles.filterActions}>
      <Button color="primary" variant="outlined" disabled={disabled} onClick={actions.submitFilters}>
        {t('common.query')}
      </Button>
      <Tooltip
        title={t('monitor.clearFilters')}
        trigger={['hover', 'focus']}
        open={canClear && clearHintOpen}
        onOpenChange={setClearHintOpen}
      >
        <Button
          icon={<ClearOutlined aria-hidden />}
          aria-label={t('monitor.clearFilters')}
          disabled={!canClear}
          onClick={() => {
            setClearHintOpen(false);
            actions.clearFilters();
          }}
        />
      </Tooltip>
      <Tooltip title={t('common.refresh')} trigger={['hover', 'focus']}>
        <Button
          icon={<ReloadOutlined aria-hidden spin={refreshing} />}
          aria-label={t('common.refresh')}
          aria-busy={refreshing}
          disabled={disabled || refreshing}
          onClick={() => void actions.refresh()}
        />
      </Tooltip>
    </div>
  );
}

function AppFilter({
  evidence,
  value,
  change,
  disabled
}: {
  evidence: MonitorAppsEvidence;
  value: string;
  change: (value: string) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  if (evidence.kind === 'loading')
    return (
      <div role="status">
        <Spin size="small" />
      </div>
    );
  if (evidence.kind === 'unavailable') return <Alert showIcon type="warning" message={t('common.unavailable')} />;
  if (evidence.kind === 'error') return <Alert showIcon type="error" message={t('common.routeError.description')} />;
  return (
    <Select
      aria-label={t('monitor.application')}
      allowClear
      showSearch
      disabled={disabled}
      optionFilterProp="label"
      placeholder={t('monitor.application')}
      value={value || undefined}
      options={evidence.options}
      onChange={next => change(next ?? '')}
    />
  );
}

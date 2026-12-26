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

import { Select, Button } from 'antd';
import { useTranslation } from 'react-i18next';
import { useMonitorOptions, type DashboardMonitor } from '../runtime/use-native-dashboard-monitors';
type Props = {
  app?: string | undefined;
  ids: number[];
  compareTo?: number;
  disabled?: boolean;
  label: string;
  onChange: (targets: DashboardMonitor[]) => void;
};
export function DashboardMonitorPicker({ app, ids, compareTo, disabled, label, onChange }: Props) {
  const { t } = useTranslation();
  const multiple = compareTo !== undefined;
  const { search, setSearch, pages, selected, targets, noPeers } = useMonitorOptions(app, ids, compareTo);
  return (
    <label data-compare-monitors={multiple || undefined}>
      {label}
      <Select
        aria-label={label}
        showSearch
        allowClear={!!multiple}
        disabled={disabled || noPeers}
        placeholder={noPeers ? t('signalDashboard.native.noPeers') : undefined}
        {...(multiple ? { mode: 'multiple' as const, maxCount: 31 } : {})}
        filterOption={false}
        searchValue={search}
        onSearch={setSearch}
        loading={pages.isFetching}
        {...(multiple ? { value: ids } : ids[0] ? { value: ids[0] } : { value: null })}
        notFoundContent={t(emptyMessage(pages))}
        labelRender={({ value, label: fallback }) => {
          const row = targets.find(target => target.id === value);
          if (!row) return fallback ?? value;
          return targets.some(other => other.id !== row.id && other.name === row.name)
            ? row.name + ' (#' + row.id + ')'
            : row.name;
        }}
        options={targets.map(row => ({ value: row.id, label: row.name + ' · ' + row.app + ' (#' + row.id + ')' }))}
        onChange={(value: number | number[]) => {
          const values = Array.isArray(value) ? value : [value];
          const next = values.map(id => targets.find(row => row.id === id));
          if (next.every((row): row is DashboardMonitor => !!row)) {
            setSearch('');
            onChange(next);
          }
        }}
      />
      {pages.hasNextPage && (
        <Button size="small" disabled={pages.isFetchingNextPage} onClick={() => void pages.fetchNextPage()}>
          {t('signalDashboard.native.more')}
        </Button>
      )}
      {(pages.isError || selected.some(q => q.isError)) && (
        <span role="alert">{t('signalDashboard.native.loadFailed')}</span>
      )}
    </label>
  );
}

function emptyMessage(pages: { isError: boolean; isFetching: boolean }) {
  if (pages.isError) return 'signalDashboard.native.loadFailed';
  return pages.isFetching ? 'common.loading' : 'signalDashboard.native.noMonitors';
}

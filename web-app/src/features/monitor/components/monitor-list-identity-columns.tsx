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

import { CopyOutlined } from '@ant-design/icons';
import { Button, Tooltip } from 'antd';
import type { SortOrder } from 'antd/es/table/interface';
import type { TFunction } from 'i18next';

import { monitorDiscoveryTypeKey } from '../model/monitor-model';
import { isMonitorRowDisappeared, type MonitorListRow } from '../model/monitor-list-snapshot';

import { MonitorLabels } from './monitor-list-labels';
import styles from './monitor-list-table.module.css';
import type { MonitorColumn } from './use-monitor-columns';

type MonitorIdentityActions = {
  changeApp: (app: string) => void;
  copyInstance: (instance: string) => Promise<boolean>;
};

export function monitorIdentityColumns(
  t: TFunction,
  nameSortOrder: SortOrder,
  actions: MonitorIdentityActions,
  operating: boolean
): MonitorColumn[] {
  return [
    {
      title: t('monitor.name'),
      dataIndex: 'name',
      minWidth: 156,
      share: 30,
      sorter: true,
      sortOrder: nameSortOrder,
      className: styles.identityCell ?? '',
      render: (_value: string, row) =>
        renderMonitorTarget(row, actions.copyInstance, t, operating || isMonitorRowDisappeared(row))
    },
    {
      title: t('monitor.editor.labels'),
      dataIndex: 'labels',
      minWidth: 156,
      share: 30,
      className: styles.labelsCell ?? '',
      render: (_value: unknown, row) => <MonitorLabels row={row} />
    },
    {
      title: t('monitor.application'),
      dataIndex: 'app',
      minWidth: 92,
      share: 10,
      className: styles.appCell ?? '',
      render: (value: string, row) => (
        <Button
          size="small"
          type="link"
          data-hb-action="row"
          className={styles.appFilter ?? ''}
          disabled={operating || isMonitorRowDisappeared(row)}
          title={value}
          onClick={() => actions.changeApp(value)}
        >
          <span>{value}</span>
        </Button>
      )
    }
  ];
}

function renderMonitorTarget(
  monitor: MonitorListRow,
  copyInstance: MonitorIdentityActions['copyInstance'],
  t: TFunction,
  disabled: boolean
) {
  const discoveryTypeKey = monitorDiscoveryTypeKey(monitor.scrape);
  const { name, instance } = monitor;
  const copyLabel = t('monitor.copyEndpoint', { instance });
  const copy = !discoveryTypeKey && (
    <Tooltip title={copyLabel} trigger={['hover', 'focus']}>
      <Button
        size="small"
        type="text"
        data-hb-action="row"
        icon={<CopyOutlined aria-hidden />}
        aria-label={copyLabel}
        disabled={disabled}
        onClick={() => void copyInstance(instance)}
      />
    </Tooltip>
  );
  return (
    <div className={styles.name}>
      <div className={styles.identityLine}>
        <strong title={name}>{name}</strong>
        {instance === name && copy}
      </div>
      {discoveryTypeKey && <span>{t(discoveryTypeKey)}</span>}
      {!discoveryTypeKey && instance !== name && (
        <div className={styles.identityLine}>
          <span title={instance}>{instance}</span>
          {copy}
        </div>
      )}
    </div>
  );
}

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

import { EyeInvisibleOutlined, GroupOutlined, SettingOutlined, TableOutlined } from '@ant-design/icons';
import { Button, Dropdown, type MenuProps } from 'antd';
import { useTranslation } from 'react-i18next';
import type { TraceFacetField } from '../model/explore-trace-analytics';
import { toggleTraceColumn, traceColumnAvailable, type TraceView } from '../model/explore-trace-view';
import styles from './trace-facet-menu.module.css';

export type TraceRailField = TraceFacetField | 'httpStatus' | 'duration';
export type TraceFacetView = { view: TraceView; onChange: (view: TraceView) => void };

const columns = { serviceName: 'service', duration: 'duration', httpStatus: 'httpStatus' } as const;

export function TraceFacetMenu({
  field,
  label,
  display,
  hide
}: {
  field: TraceRailField;
  label: string;
  display?: TraceFacetView | undefined;
  hide: () => void;
}) {
  const { t } = useTranslation();
  const items: NonNullable<MenuProps['items']> = [];
  if (display) {
    const { view, onChange } = display;
    const column = field === 'operationName' || field === 'environment' ? undefined : columns[field];
    if (column && view.mode === 'list' && traceColumnAvailable(view.population, column)) {
      items.push({
        key: 'column',
        icon: <TableOutlined aria-hidden />,
        label: t(view.columns.includes(column) ? 'explore.logFieldMenu.removeColumn' : 'explore.logColumns.add'),
        onClick: () => onChange({ ...view, columns: toggleTraceColumn(view.columns, column) })
      });
    }
    if (field !== 'duration' && field !== 'httpStatus') {
      items.push({
        key: 'group',
        icon: <GroupOutlined aria-hidden />,
        label: t('explore.logFieldMenu.groupBy', { field: label }),
        disabled: view.mode === 'groups' && view.groupBy === field,
        onClick: () => onChange({ ...view, mode: 'groups', groupBy: field })
      });
    }
  }
  items.push({
    key: 'hide',
    icon: <EyeInvisibleOutlined aria-hidden />,
    label: t('exploreTrace.searchBar.hideFacet'),
    onClick: hide
  });
  const title = t('explore.logFieldMenu.actions', { field: label });
  return (
    <Dropdown trigger={['click']} placement="bottomRight" autoFocus menu={{ items }}>
      <Button
        type="text"
        className={styles.facetAction ?? ''}
        aria-haspopup="menu"
        aria-label={title}
        title={title}
        icon={<SettingOutlined aria-hidden />}
      />
    </Dropdown>
  );
}

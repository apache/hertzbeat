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

import { Button, Input } from 'antd';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SignalResultTable } from '@/platform/perses';
import { MetricInventoryDownload } from './metric-inventory-download';
import type { InventoryNextPage } from '../model/metric-inventory-export';
import { METRIC_SEARCH_MAX_LENGTH, type MetricInventoryViewModel } from '../model/explore-metric-inventory';
import {
  inventoryColumns,
  inventoryValue,
  type InventoryColumn,
  type InventoryItem,
  type InventoryLayout
} from '../model/metric-inventory-columns';
import { CatalogStatus } from './metric-catalog-status';
import styles from './metric-inventory-table.module.css';

type Props = {
  model: MetricInventoryViewModel;
  layout: InventoryLayout;
  inspect: (name: string) => void;
  next: InventoryNextPage;
};

export function MetricInventoryTable({ model, layout, inspect, next }: Props) {
  const { t } = useTranslation();
  const chooserId = useId();
  const [columnsOpen, setColumnsOpen] = useState(false);
  const label = (id: InventoryColumn) => t('explore.metricInventory.fields.' + id);
  const data = model.state === 'ready' ? model.data : undefined;
  return (
    <>
      <div className={styles.controls}>
        <Input
          value={model.search}
          maxLength={METRIC_SEARCH_MAX_LENGTH}
          onPressEnter={event => event.preventDefault()}
          onChange={event => model.setSearch(event.target.value)}
          aria-label={t('exploreMetric.searchMetrics')}
          placeholder={t('exploreMetric.searchMetrics')}
        />
        <Button aria-expanded={columnsOpen} aria-controls={chooserId} onClick={() => setColumnsOpen(!columnsOpen)}>
          {t('explore.metricInventory.columns')}
        </Button>
        <MetricInventoryDownload data={data} columns={layout.visible} next={next} />
      </div>
      {layout.failed && (
        <p role="alert">
          {t('explore.metricInventory.preferencesFailed')}{' '}
          <Button size="small" onClick={layout.retry}>
            {t('common.retry')}
          </Button>
        </p>
      )}
      <div id={chooserId} hidden={!columnsOpen}>
        {columnsOpen && <InventoryColumnChooser layout={layout} label={label} />}
      </div>
      <div aria-live="polite">
        <CatalogStatus model={model} t={t} />
      </div>
      {data && data.items.length > 0 && (
        <InventoryRows items={data.items} layout={layout} label={label} inspect={inspect} />
      )}
    </>
  );
}

function InventoryRows({
  items,
  layout,
  label,
  inspect
}: {
  items: InventoryItem[];
  layout: InventoryLayout;
  label: (id: InventoryColumn) => string;
  inspect: Props['inspect'];
}) {
  const { t } = useTranslation();
  return (
    <div className={styles.scroll}>
      <SignalResultTable
        aria-label={t('explore.metricInventory.title')}
        columns={layout.visible.map(id => ({
          id,
          label: label(id),
          width: id === 'metricName' || id.endsWith('At') ? 225 : 150
        }))}
        editable={!layout.locked}
        onReorder={layout.reorder}
        widthControls={{ widths: layout.widths, onResize: layout.resize }}
      >
        <tbody>
          {items.map(item => (
            <SignalResultTable.Row key={item.metricName}>
              {layout.visible.map(id => (
                <td key={id}>
                  <InventoryCell {...{ item, id, inspect }} />
                </td>
              ))}
            </SignalResultTable.Row>
          ))}
        </tbody>
      </SignalResultTable>
    </div>
  );
}

function InventoryCell({ item, id, inspect }: { item: InventoryItem; id: InventoryColumn; inspect: Props['inspect'] }) {
  const value = inventoryValue(item, id);
  if (id === 'metricName')
    return (
      <button className={styles.name} type="button" onClick={() => inspect(item.metricName)}>
        {value}
      </button>
    );
  if (!value) return <>—</>;
  if (id.endsWith('At')) return <time dateTime={value}>{value}</time>;
  return <span title={value}>{value}</span>;
}

function InventoryColumnChooser({
  layout,
  label
}: {
  layout: InventoryLayout;
  label: (id: InventoryColumn) => string;
}) {
  const { t } = useTranslation();
  return (
    <div
      role="group"
      aria-label={t('explore.metricInventory.columns')}
      data-inventory-columns
      className={styles.choices}
    >
      {inventoryColumns.map(id => (
        <label key={id}>
          <input
            type="checkbox"
            checked={layout.visible.includes(id)}
            disabled={layout.locked || id === 'metricName'}
            onChange={() => layout.toggle(id)}
          />
          {label(id)}
        </label>
      ))}
      <Button type="link" disabled={layout.locked} onClick={layout.reset}>
        {t('explore.metricInventory.reset')}
      </Button>
    </div>
  );
}

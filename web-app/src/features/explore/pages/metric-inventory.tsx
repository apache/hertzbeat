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

import { useState, type ReactNode } from 'react';
import { Button } from 'antd';
import { useTranslation } from 'react-i18next';
import { useDerivedMetricWorkspace } from '../controller/use-derived-metrics';
import { DerivedMetrics } from './derived-metrics';
import { useMetricTagEntry } from '../controller/use-metric-tag-policy';
import { MetricTagConfiguration } from './metric-tag-configuration';
import { MetricGovernanceEntry } from './metric-governance-entry';
import { MetricInventoryInspection } from './metric-inventory-inspection';
import styles from '../components/metric-inventory-table.module.css';
import { MetricQueryActivity } from '../components/metric-query-activity';
import type { MetricCatalogSelection, QueryActivity } from '../model/explore-metric-inventory';
import { MetricInventoryDialog } from '../components/metric-inventory-dialog';
import { MetricInventoryTable } from '../components/metric-inventory-table';
import { useMetricInventory } from '../controller/use-metric-inventory';
import { useMetricInventoryColumns } from '../controller/use-metric-inventory-columns';
import type { ExploreQuery } from '../model/explore-query';

type Props = { query: ExploreQuery; select: MetricCatalogSelection };

export function MetricInventory({ query, select, issue }: Props & { issue?: ReactNode }) {
  return (
    <MetricInventoryDialog>
      {close => (
        <>
          {issue}
          <InventoryContents
            query={query}
            select={(name, metadata) => {
              if (select(name, metadata) !== false) close();
            }}
          />
        </>
      )}
    </MetricInventoryDialog>
  );
}

function InventoryContents({ query, select }: Props) {
  const owner = useDerivedMetricWorkspace(query.source);
  const { t } = useTranslation();
  const [active, open] = useState<{ workspace: string; source?: string | undefined }>();
  if (owner && active?.workspace === owner) {
    return (
      <DerivedMetrics
        key={owner}
        workspace={owner}
        source={active.source}
        select={select}
        close={() => open(undefined)}
      />
    );
  }
  return (
    <NativeInventory
      query={query}
      select={select}
      derivedAction={source =>
        owner && <Button onClick={() => open({ workspace: owner, source })}>{t('explore.derivedMetrics.title')}</Button>
      }
    />
  );
}

function NativeInventory({ query, select, derivedAction }: Props & { derivedAction: (name?: string) => ReactNode }) {
  const [activity, setActivity] = useState<QueryActivity>('all');
  const model = useMetricInventory(query, { activity });
  const layout = useMetricInventoryColumns();
  const [name, inspect] = useState<string>();
  const { t } = useTranslation();
  const data = model.data;
  const item = data?.items.find(row => row.metricName === name);
  const context = data?.context;
  const metric = { ...query, signal: 'metrics' as const };
  const window = context?.start != null && context.end != null ? { from: context.start, to: context.end } : undefined;
  const tags = useMetricTagEntry(query, window, item);
  if (tags.editor) {
    return (
      <MetricTagConfiguration
        initial={tags.editor.names}
        window={tags.editor.window}
        query={metric}
        close={tags.close}
      />
    );
  }
  return (
    <MetricGovernanceEntry scope={tags.governance}>
      {governance => (
        <div className={item ? styles.inspectionLayout : undefined}>
          <section className={styles.inventoryList}>
            <MetricQueryActivity
              value={activity}
              change={setActivity}
              since={data?.activitySince}
              unavailable={data?.activityState === 'unavailable'}
            />
            <div className={styles.controls}>
              {governance}
              {derivedAction(item?.metricName)}
              {tags.bulk && <Button onClick={tags.bulk}>{t('explore.tagPolicy.bulk')}</Button>}
            </div>
            <MetricInventoryTable model={model} layout={layout} inspect={inspect} next={model.nextPage} />
          </section>
          {item && (
            <MetricInventoryInspection
              key={JSON.stringify([item.metricName, query.source, window])}
              item={item}
              query={metric}
              window={window}
              manageTags={tags.single}
              close={() => inspect(undefined)}
              select={() => select(item.metricName, item.metadata)}
            />
          )}
        </div>
      )}
    </MetricGovernanceEntry>
  );
}

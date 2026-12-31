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

import { topologyNodeLabel } from '../model/topology-map-display';
import { Button, Drawer, Input, Segmented } from 'antd';
import { ExpandOutlined } from '@ant-design/icons';
import { useTranslation } from 'react-i18next';
import { useDependencyResources } from '../controller/use-dependency-resources';
import type { ReactNode } from 'react';
import type { ServiceTrendScope } from '../model/service-trend';
import type { TopologyNode } from '../model/topology-contract';
import { formatShortLocalTimeRange } from '@/shared/time';
import { ResourceResults } from '../components/service-resource-results';
import styles from '../components/service-map-dependency-table.module.css';

type PanelProps = { scope: ServiceTrendScope; target: TopologyNode; charts: ReactNode };
type InvestigationView = ReturnType<typeof useDependencyResources>;

export function DependencyResourcesPanel({ scope, target, charts }: PanelProps) {
  const { t } = useTranslation();
  const view = useDependencyResources(scope, target);
  const close = () => view.change({ expanded: false, groupBy: 'resource', search: '', sort: 'errors', page: 0 });
  return (
    <section className={styles.resourceSection} aria-label={t('serviceMap.invokedResources')}>
      <div className={styles.resourceHead}>
        <strong>{t('serviceMap.invokedResources')}</strong>
        <Button
          size="small"
          data-hb-action="toolbar"
          icon={<ExpandOutlined />}
          aria-label={t('serviceMap.expandInvestigation')}
          title={t('serviceMap.expandInvestigation')}
          onClick={() => view.change({ expanded: true })}
        />
      </div>
      {!view.expanded && <ResourceResults scope={scope} view={view} />}
      <Drawer
        open={view.expanded}
        onClose={close}
        destroyOnHidden
        width="min(1024px, 94vw)"
        title={topologyNodeLabel(scope.source) + ' → ' + topologyNodeLabel(target)}
      >
        <div className={styles.investigation}>
          <div className={styles.investigationScope}>
            <strong>{t('serviceMap.invokedResources')}</strong>
            <span>
              {formatShortLocalTimeRange(scope.window.from, scope.window.to, { date: true, timeZone: scope.zone })}
            </span>
          </div>
          <div className={styles.investigationCharts}>{charts}</div>
          <ResourceControls view={view} />
          <ResourceResults scope={scope} view={view} wide />
        </div>
      </Drawer>
    </section>
  );
}

function ResourceControls({ view }: { view: InvestigationView }) {
  const { t } = useTranslation();
  return (
    <div className={styles.resourceTools}>
      <Segmented
        value={view.groupBy}
        options={[
          { value: 'resource', label: t('serviceMap.resource') },
          { value: 'operation', label: t('serviceMap.callerOperation') }
        ]}
        onChange={groupBy => view.change({ groupBy: groupBy === 'operation' ? 'operation' : 'resource', page: 0 })}
      />
      <Input.Search
        allowClear
        maxLength={128}
        defaultValue={view.search}
        aria-label={t('serviceMap.searchResources')}
        placeholder={t('serviceMap.searchResources')}
        onSearch={value => view.change({ search: value.trim(), page: 0 })}
      />
    </div>
  );
}

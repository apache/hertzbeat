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

import { Flex, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { OperationalPageHeader } from '@/shared/operational-page';
import { formatTopologyWindow } from '../model/topology-display';
import type { TopologyPageActions, TopologyPageState } from '../model/topology-page-contract';
import type { TopologyInteraction } from '../model/topology-view-model';
import { MapDashboardLink } from './map-dashboard-link';
import { ServiceMapTimeWindow } from './service-map-time-window';
import styles from './topology-page.module.css';

type Props = {
  state: Omit<TopologyPageState, 'interaction'>;
  selected: TopologyInteraction['selected'];
  changeScope: TopologyPageActions['changeScope'];
};

export function TopologyContextBand({ state, selected, changeScope }: Props) {
  const { t } = useTranslation();
  const { evidence, query, directory, fixedMapWindow } = state;
  const summary = evidence.kind === 'ready' ? evidence.presentation.summary : undefined;
  const hasActions = directory || summary || (fixedMapWindow && query?.window);
  return (
    <OperationalPageHeader
      title={t('topology.title')}
      description={t('topology.context.subtitle')}
      actions={
        hasActions && (
          <div className={styles.contextFacts} data-fixed={fixedMapWindow}>
            <ContextLinks state={state} selected={selected} />
            {summary && <ContextFact label={t('topology.summary.displayedNodes')} value={String(summary.nodeCount)} />}
            {summary && <ContextFact label={t('topology.summary.displayedEdges')} value={String(summary.edgeCount)} />}
            <ContextWindow state={state} changeScope={changeScope} />
          </div>
        )
      }
    />
  );
}

function ContextLinks({ state, selected }: Pick<Props, 'state' | 'selected'>) {
  const { t } = useTranslation();
  const { directory, canSaveDashboard, query, evidence } = state;
  const dashboard = evidence.kind === 'ready' && canSaveDashboard && query && (
    <MapDashboardLink query={query} selected={selected} />
  );
  if (!directory && !dashboard) return null;
  return (
    <Flex gap="small" wrap className={styles.contextLinks ?? ''}>
      {directory && <Link {...directory}>{t('services.directory')}</Link>}
      {dashboard}
    </Flex>
  );
}

function ContextWindow({ state, changeScope }: Pick<Props, 'state' | 'changeScope'>) {
  const { i18n, t } = useTranslation();
  const { query, fixedMapWindow, evidence } = state;
  if (fixedMapWindow && query?.window) return <ServiceMapTimeWindow query={query} changeScope={changeScope} />;
  if (evidence.kind !== 'ready') return null;
  return (
    <ContextFact
      label={t('topology.summary.window')}
      value={formatTopologyWindow(query?.window, i18n.resolvedLanguage || i18n.language, query?.timeZone)}
    />
  );
}

function ContextFact({ label, value }: { label: string; value: string }) {
  return (
    <div className={styles.contextFact}>
      <Typography.Text type="secondary">{label}</Typography.Text>
      <Typography.Text strong>{value}</Typography.Text>
    </div>
  );
}

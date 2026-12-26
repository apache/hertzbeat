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

import { ArrowDownOutlined, ArrowUpOutlined } from '@ant-design/icons';
import { Descriptions, List, Typography } from 'antd';
import { useTranslation } from 'react-i18next';

import type { TopologyInspectorRelation } from '../model/topology-inspector-model';
import { EdgeInspector } from './topology-edge-inspector';
import type { NodeInspectorSelection, TopologyInspectorProps } from './topology-inspector-elements';
import { nullable } from './topology-inspector-display';
import { InspectorActions, InspectorSection, InspectorTitle } from './topology-inspector-elements';
import { TopologyInspectorMetrics } from './topology-inspector-metrics';
import { TopologyMetricValue } from './topology-metric-value';
import styles from './topology-inspector.module.css';

export function TopologyInspectorContent({ selected, window, actions, evidence }: TopologyInspectorProps) {
  return selected.kind === 'node' ? (
    <NodeInspector selected={selected} window={window} actions={actions} evidence={evidence} />
  ) : (
    <EdgeInspector selected={selected} window={window} actions={actions} evidence={evidence} />
  );
}

function NodeInspector({
  selected,
  window,
  actions,
  evidence
}: TopologyInspectorProps & { selected: NodeInspectorSelection }) {
  const { t } = useTranslation();
  const { node } = selected;
  return (
    <div className={styles.inspectorContent}>
      <InspectorTitle title={node.entityName} tags={[node.entityType, node.environment]} />
      <InspectorSection title={t('topology.detail.identity')}>
        <Descriptions size="small" column={1} items={nodeIdentityItems(t, node)} />
      </InspectorSection>
      <TopologyInspectorMetrics metrics={node.redMetrics} />
      {evidence ?? (
        <>
          <RelationSection
            title={t('topology.detail.upstream', { count: selected.upstream.length })}
            icon={<ArrowUpOutlined />}
            relations={selected.upstream}
          />
          <RelationSection
            title={t('topology.detail.downstream', { count: selected.downstream.length })}
            icon={<ArrowDownOutlined />}
            relations={selected.downstream}
          />
        </>
      )}
      <InspectorActions
        openLabel={t('topology.detail.openEntity')}
        queryLabel={t('topology.detail.querySignals')}
        alternatives={
          node.entityType === 'service' && window
            ? (['logs', 'traces'] as const).map(signal => ({
                label: t(signal === 'logs' ? 'entity.explore.logs' : 'entity.explore.traces'),
                open: () => actions.querySignals(node, window, signal)
              }))
            : []
        }
        canQuery={Boolean(window && node.entityType === 'service')}
        onOpen={node.entityId === null ? undefined : () => actions.openEntity(node.entityId!)}
        onQuery={() => {
          if (window) actions.querySignals(node, window);
        }}
      />
    </div>
  );
}

function RelationSection({
  title,
  icon,
  relations
}: {
  title: string;
  icon: React.ReactNode;
  relations: TopologyInspectorRelation[];
}) {
  const { t } = useTranslation();
  return (
    <InspectorSection title={title}>
      {relations.length ? (
        <List
          size="small"
          bordered
          dataSource={relations}
          renderItem={relation => (
            <List.Item>
              <List.Item.Meta
                avatar={icon}
                title={relation.counterpart?.entityName ?? relation.externalTarget ?? t('topology.metrics.unavailable')}
                description={relation.counterpart?.entityType ?? relation.edge.relationType}
              />
              <TopologyMetricValue kind="rate" value={relation.edge.redMetrics.requestRatePerSecond} />
            </List.Item>
          )}
        />
      ) : (
        <Typography.Text type="secondary">{t('topology.detail.noRelations')}</Typography.Text>
      )}
    </InspectorSection>
  );
}

function nodeIdentityItems(t: (key: string) => string, node: NodeInspectorSelection['node']) {
  return [
    { key: 'entityId', label: t('topology.detail.entityId'), children: node.entityId },
    { key: 'type', label: t('topology.detail.node'), children: node.entityType },
    { key: 'environment', label: t('topology.detail.environment'), children: nullable(node.environment) },
    { key: 'namespace', label: t('topology.detail.namespace'), children: nullable(node.namespace) }
  ];
}

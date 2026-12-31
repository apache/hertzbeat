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
import { Button, Descriptions, type DescriptionsProps, List, Typography } from 'antd';
import { useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { ServiceHealthStatus } from '@/shared/service-catalog/service-health-status';

import type { TopologyInspectorRelation } from '../model/topology-inspector-model';
import { topologyNodeLabel } from '../model/topology-map-display';
import type { TopologyPageActions } from '../model/topology-page-contract';
import { EdgeInspector } from './topology-edge-inspector';
import type { NodeInspectorSelection, TopologyInspectorProps } from './topology-inspector-elements';
import { nullable } from './topology-inspector-display';
import { InspectorActions, InspectorSection, InspectorTitle } from './topology-inspector-elements';
import { TopologyInspectorMetrics } from './topology-inspector-metrics';
import { TopologyMetricValue } from './topology-metric-value';
import styles from './topology-inspector.module.css';

type ContentProps = TopologyInspectorProps & {
  timeZone: string | undefined;
  selectEdge: TopologyPageActions['selectEdge'];
};

export function TopologyInspectorContent(props: ContentProps) {
  const pendingEdge = useRef<string>();
  const { selected } = props;
  if (selected.kind === 'node') {
    const selectEdge = (id: string) => {
      pendingEdge.current = id;
      props.selectEdge(id);
    };
    return <NodeInspector {...props} selected={selected} selectEdge={selectEdge} />;
  }
  const focusEdge = (heading: HTMLElement | null) => {
    if (!heading || pendingEdge.current !== selected.edge.id) return;
    pendingEdge.current = undefined;
    heading.focus();
  };
  return <EdgeInspector {...props} selected={selected} titleRef={focusEdge} />;
}

function NodeInspector({
  selected,
  window,
  timeZone,
  selectEdge,
  actions,
  evidence
}: ContentProps & { selected: NodeInspectorSelection }) {
  const { t } = useTranslation();
  const { node } = selected;
  return (
    <div className={styles.inspectorContent}>
      <InspectorTitle title={topologyNodeLabel(node)} tags={[node.entityType, node.environment]} />
      <InspectorSection title={t('topology.detail.identity')}>
        <Descriptions size="small" column={1} items={nodeIdentityItems(t, node, timeZone)} />
      </InspectorSection>
      <TopologyInspectorMetrics metrics={node.redMetrics} />
      {evidence ?? (
        <>
          <RelationSection
            title={t('topology.detail.upstream', { count: selected.upstream.length })}
            icon={<ArrowUpOutlined />}
            relations={selected.upstream}
            selectEdge={selectEdge}
          />
          <RelationSection
            title={t('topology.detail.downstream', { count: selected.downstream.length })}
            icon={<ArrowDownOutlined />}
            relations={selected.downstream}
            selectEdge={selectEdge}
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

function relationItems(relations: TopologyInspectorRelation[], fallback: string) {
  const items = relations.map(({ edge, counterpart, externalTarget }) => {
    const name = counterpart ? topologyNodeLabel(counterpart) : (externalTarget ?? fallback);
    return { edge, counterpart, label: name + ' · ' + edge.relationType };
  });
  for (const field of ['relationSource', 'id'] as const) {
    const counts = new Map<string, number>();
    for (const { label } of items) counts.set(label, (counts.get(label) ?? 0) + 1);
    for (const item of items) {
      if ((counts.get(item.label) ?? 0) > 1) item.label += ' · ' + item.edge[field];
    }
  }
  return items;
}

function RelationSection({
  title,
  icon,
  relations,
  selectEdge
}: {
  title: string;
  icon: React.ReactNode;
  relations: TopologyInspectorRelation[];
  selectEdge: TopologyPageActions['selectEdge'];
}) {
  const { t } = useTranslation();
  return (
    <InspectorSection title={title}>
      {relations.length ? (
        <List
          size="small"
          bordered
          rowKey={relation => relation.edge.id}
          dataSource={relationItems(relations, t('topology.metrics.unavailable'))}
          renderItem={relation => (
            <List.Item>
              <List.Item.Meta
                avatar={icon}
                title={
                  <Button
                    type="link"
                    className={styles.relationLink ?? ''}
                    onClick={() => selectEdge(relation.edge.id)}
                  >
                    {relation.label}
                  </Button>
                }
                description={relation.counterpart?.entityType}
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

function nodeIdentityItems(t: (key: string) => string, node: NodeInspectorSelection['node'], timeZone?: string) {
  const items: DescriptionsProps['items'] = [
    { key: 'entityId', label: t('topology.detail.entityId'), children: node.entityId },
    { key: 'type', label: t('topology.detail.node'), children: node.entityType },
    { key: 'environment', label: t('topology.detail.environment'), children: nullable(node.environment) },
    { key: 'namespace', label: t('topology.detail.namespace'), children: nullable(node.namespace) }
  ];
  if (node.observation) {
    items.push({
      key: 'health',
      label: t('serviceMap.health'),
      children: (
        <ServiceHealthStatus
          evidence={node.observation.profile}
          timeZone={timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone}
        />
      )
    });
  }
  return items;
}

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

import { topologyNodeLabel } from '../model/topology-map-display';
import { Button } from 'antd';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { observedCountKey } from '../model/topology-contract';
import type { TopologyPresentation } from '../model/topology-view-model';
import type { resolveTopologyInspectorSelection } from '../model/topology-inspector-model';
import type { useMapPaths } from './use-map-paths';
import { TopologyMetricValue } from './topology-metric-value';

export function MapSummary({
  groups,
  presentation,
  item,
  hidden,
  paths,
  moreRelations,
  loading,
  failure,
  href
}: {
  presentation: TopologyPresentation;
  groups: React.ReactNode;
  item: ReturnType<typeof resolveTopologyInspectorSelection>;
  hidden: number;
  paths: ReturnType<typeof useMapPaths>;
  href: string | undefined;
  moreRelations?: (() => void) | undefined;
  loading: boolean;
  failure?: string | undefined;
}) {
  const { t } = useTranslation();
  const { name, metrics } = selectedSummary(item);
  return (
    <footer>
      <MapCounts view={presentation} />
      {groups}
      {hidden > 0 && (
        <Button type="link" size="small" onClick={paths.toggle}>
          {t(paths.expanded ? 'serviceMap.collapsePath' : 'serviceMap.expandPath', { count: hidden })}
        </Button>
      )}
      {failure && <span role="alert">{t('topology.evidence.' + failure)}</span>}
      {moreRelations && (
        <Button type="link" size="small" onClick={moreRelations} disabled={loading}>
          {t('serviceMap.loadRelations')}
        </Button>
      )}
      {presentation.summary.partial && <span>{t('topology.partial.title')}</span>}
      {name && <strong>{name}</strong>}
      {item?.kind === 'node' && !presentation.summary.partial && (
        <span>
          {t('serviceMap.visibleUpstream', { count: item.upstream.length })} ·{' '}
          {t('topology.detail.downstream', { count: item.downstream.length })}
        </span>
      )}
      {metrics && (
        <span>
          {t(observedCountKey(metrics))} <TopologyMetricValue kind="count" value={metrics.requestCount} /> ·{' '}
          {t('services.errorRequests')} <TopologyMetricValue kind="count" value={metrics.errorCount} /> ·{' '}
          <WidgetTiming metrics={metrics} />
        </span>
      )}
      {href && <Link to={href}>{t('signalDashboard.kinds.HertzBeatServiceMap')}</Link>}
    </footer>
  );
}

function WidgetTiming({ metrics }: { metrics: import('../model/topology-contract').TopologyRedMetrics }) {
  const { t } = useTranslation();
  const m = metrics.measurements;
  if (!m || (!m.senderSamples && !m.receiverSamples))
    return (
      <>
        {t('services.latencyP95')} <TopologyMetricValue kind="latency" value={metrics.latencyP95Ms} />
      </>
    );
  return (
    <>
      {(['sender', 'receiver'] as const)
        .filter(side => m[`${side}Samples`] > 0)
        .map((side, index) => (
          <span key={side}>
            {index > 0 && ' · '}
            {t('serviceMap.' + side + 'P95')} <TopologyMetricValue kind="latency" value={m[`${side}P95Ms`]} />
          </span>
        ))}
    </>
  );
}

function selectedSummary(item: ReturnType<typeof resolveTopologyInspectorSelection>) {
  const name =
    item?.kind === 'node'
      ? topologyNodeLabel(item.node)
      : item?.kind === 'edge'
        ? [
            item.source ? topologyNodeLabel(item.source) : undefined,
            item.target ? topologyNodeLabel(item.target) : item.externalTarget
          ].join(' → ')
        : undefined;
  const metrics = item?.kind === 'edge' ? item.edge.redMetrics : item?.node.redMetrics;
  return { name, metrics };
}

function MapCounts({ view }: { view: TopologyPresentation }) {
  const { t } = useTranslation();
  const declared = view.graph.edges.filter(edge => edge.relationSource === 'manual-dependency').length;
  const peers = view.graph.nodes.filter(n => n.evidenceBadges.includes('inferred-peer')).length;
  return (
    <span>
      {t(peers ? 'serviceMap.peerCounts' : 'serviceMap.counts', {
        nodes: view.graph.nodes.length - peers,
        peers,
        edges: view.graph.edges.length - declared
      })}
      {declared > 0 && ' · ' + t('catalogDependency.declaredCount', { count: declared })}
    </span>
  );
}

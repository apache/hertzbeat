/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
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

import type { TopologyEdge } from '../model/topology-contract';
import { serviceCallSource } from '../model/topology-service-source';
import { topologyNodeLabel } from '../model/topology-map-display';
import { Descriptions } from 'antd';
import { useTranslation } from 'react-i18next';

import type { TopologyInspectorProps, EdgeInspectorSelection } from './topology-inspector-elements';
import { nullable } from './topology-inspector-display';
import { InspectorActions, InspectorSection, InspectorTitle } from './topology-inspector-elements';
import { TopologyInspectorMetrics } from './topology-inspector-metrics';
import { ServiceCallSample } from './service-call-sample';
import styles from './topology-inspector.module.css';

// The call evidence ends with the trace ID and optional original operation, even after retargeting.
function sampleOperation(edge: TopologyEdge) {
  const { sampleTraceId, sampleSpanId, evidenceBadges } = edge;
  if (!sampleTraceId || !sampleSpanId || evidenceBadges[0] !== serviceCallSource) return;
  if (evidenceBadges.at(-2) !== sampleTraceId) return;
  return evidenceBadges.at(-1);
}

export function EdgeInspector({
  selected,
  evidence,
  window,
  actions,
  titleRef
}: TopologyInspectorProps & { selected: EdgeInspectorSelection; titleRef?: React.Ref<HTMLElement> }) {
  const { t } = useTranslation();
  const { edge, source } = selected;
  const operation = sampleOperation(edge);
  const target = selected.target ? topologyNodeLabel(selected.target) : selected.externalTarget;
  const title =
    edge.sampleTime === undefined
      ? edge.relationType
      : t(edge.evidenceBadges[1] === 'inferred-peer' ? 'topology.detail.inferredCall' : 'topology.detail.observedCall');

  return (
    <div className={styles.inspectorContent}>
      <InspectorTitle title={title} tags={[edge.status]} titleRef={titleRef} />
      {window && edge.sampleTime !== undefined && <ServiceCallSample edge={edge} window={window} />}
      <InspectorSection title={t('topology.detail.identity')}>
        <Descriptions
          size="small"
          column={1}
          items={[
            {
              key: 'source',
              label: t('topology.detail.source'),
              children: source ? topologyNodeLabel(source) : edge.sourceNodeId
            },
            { key: 'target', label: t('topology.detail.target'), children: nullable(target) },
            { key: 'relationSource', label: t('topology.detail.relationSource'), children: edge.relationSource },
            ...(operation ? [{ key: 'operation', label: t('services.operation'), children: operation }] : []),
            { key: 'relationId', label: t('topology.detail.relationId'), children: nullable(edge.relationId) },
            { key: 'firstSeen', label: t('topology.detail.firstSeen'), children: nullable(edge.firstSeen) },
            { key: 'lastSeen', label: t('topology.detail.lastSeen'), children: nullable(edge.lastSeen) }
          ]}
        />
      </InspectorSection>
      {Object.values(edge.redMetrics).some(value => value != null) && (
        <TopologyInspectorMetrics metrics={edge.redMetrics} />
      )}
      {evidence}
      {source ? (
        <InspectorActions
          openLabel={t('topology.detail.openSourceEntity')}
          queryLabel={t('topology.detail.querySourceSignals')}
          canQuery={Boolean(window && source.entityType === 'service')}
          onOpen={source.entityId === null ? undefined : () => actions.openEntity(source.entityId!)}
          onQuery={() => {
            if (window) actions.querySignals(source, window);
          }}
        />
      ) : null}
    </div>
  );
}

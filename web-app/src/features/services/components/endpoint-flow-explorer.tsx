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

import { Button, Space } from 'antd';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { ServicesQuery } from '@/shared/navigation/services-path';
import {
  endpointFlowGraph,
  type EndpointFlow,
  type EndpointFlowVisit,
  type FlowBounds,
  type FlowFocus
} from '../model/endpoint-flow';
import { EndpointFlowCanvas } from './endpoint-flow-canvas';
import { EndpointFlowInspector } from './endpoint-flow-inspector';
import { EndpointSampleLink } from './endpoint-evidence-controls';

type Props = {
  data: EndpointFlow;
  scope: string;
  query: ServicesQuery;
  visit: EndpointFlowVisit;
  refreshing: boolean;
};

export function EndpointFlowExplorer({ data, scope, query, visit, refreshing }: Props) {
  const { t } = useTranslation();
  const {
    position: { bounds, target, resource },
    change,
    openTrace
  } = visit;
  const graph = useMemo(() => endpointFlowGraph(data, bounds), [data, bounds]);
  const node = target?.kind === 'node' ? graph.nodes.get(target.id) : undefined;
  const edge = target?.kind === 'edge' ? graph.edges.get(target.id) : undefined;
  const focus = (side: keyof FlowBounds, value?: FlowFocus) => change({ bounds: { ...bounds, [side]: value } });
  return (
    <div aria-busy={refreshing}>
      <p role="status">
        {t('services.endpointFlow.coverage', {
          matched: graph.matched,
          shown: data.flows.length,
          sampled: data.sampled,
          total: data.requests
        })}
      </p>
      <FlowBoundControls bounds={bounds} clear={side => focus(side)} />
      {!!graph.nodes.size && (
        <EndpointFlowCanvas
          graph={graph}
          scope={scope}
          selected={node || edge ? (target ?? undefined) : undefined}
          select={next => change({ target: next, resource: undefined })}
        />
      )}
      {node && (
        <EndpointFlowInspector
          key={node.id}
          node={node}
          query={query}
          openTrace={openTrace}
          focus={focus}
          resource={resource}
          setResource={next => change({ resource: next })}
        />
      )}
      {edge && (
        <p>
          {graph.nodes.get(edge.source)!.at.service} → {graph.nodes.get(edge.target)!.at.service}
          {' · '}
          {t('services.endpointFlow.edgeRequests', { count: edge.requests })}{' '}
          <EndpointSampleLink query={query} sample={edge.sample} open={openTrace} related />
        </p>
      )}
    </div>
  );
}

function FlowBoundControls({ bounds, clear }: { bounds: FlowBounds; clear: (side: keyof FlowBounds) => void }) {
  const { t } = useTranslation();
  return (
    <Space wrap>
      {(['start', 'end'] as const).map(side => {
        const bound = bounds[side];
        if (!bound) return null;
        const service = bound.service;
        const name =
          bound.resource === undefined ? service : service + ' · ' + (bound.resource ?? t('services.unnamedOperation'));
        return (
          <Button size="small" key={side} onClick={() => clear(side)}>
            {t('services.endpointFlow.clear' + (side === 'start' ? 'Start' : 'End'), { name })}
          </Button>
        );
      })}
    </Space>
  );
}

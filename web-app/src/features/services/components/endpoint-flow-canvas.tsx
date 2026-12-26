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

import { FullscreenOutlined, ZoomInOutlined, ZoomOutOutlined } from '@ant-design/icons';
import { Button, Space, theme } from 'antd';
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PersesServiceMap, type MapTarget, type ServiceMapHandle } from '@/platform/topology/perses-service-map';
import { serviceIcon } from '@/platform/topology/service-icon';
import type { EndpointFlowGraph } from '../model/endpoint-flow';
import styles from './endpoint-flow.module.css';

const ignore = () => {};

type Props = {
  graph: EndpointFlowGraph;
  scope: string;
  selected: MapTarget | undefined;
  select: (target: MapTarget | null) => void;
};

export function EndpointFlowCanvas({ graph, scope, selected, select }: Props) {
  const { t } = useTranslation();
  const { token } = theme.useToken();
  const map = useRef<ServiceMapHandle>(null);
  const [hovered, hover] = useState<MapTarget | null>(null);
  const drawing = useMemo(() => canvasData(graph, token.colorPrimary), [graph, token.colorPrimary]);
  return (
    <>
      <div className={styles.canvas}>
        <PersesServiceMap
          ref={map}
          {...drawing}
          viewportKey={scope}
          selected={selected}
          hovered={hovered ?? undefined}
          label={t('services.endpointFlow.title')}
          onSelect={select}
          onHover={hover}
          onReady={ignore}
          onScale={ignore}
        />
      </div>
      <Space.Compact>
        <Button
          size="small"
          data-hb-action="toolbar"
          aria-label={t('topology.canvas.zoomOut')}
          icon={<ZoomOutOutlined />}
          onClick={() => map.current?.zoomOut()}
        />
        <Button
          size="small"
          data-hb-action="toolbar"
          aria-label={t('topology.canvas.zoomIn')}
          icon={<ZoomInOutlined />}
          onClick={() => map.current?.zoomIn()}
        />
        <Button
          size="small"
          data-hb-action="toolbar"
          aria-label={t('topology.toolbar.fit')}
          icon={<FullscreenOutlined />}
          onClick={() => map.current?.fit()}
        />
      </Space.Compact>
    </>
  );
}

function canvasData(graph: EndpointFlowGraph, color: string) {
  const nodes = [...graph.nodes.values()].map(({ id, at }) => ({
    id,
    name: at.service,
    detail: [at.namespace, at.environment].filter(Boolean).join(' · '),
    status: 'unknown',
    inferred: at.evidence !== 'parent-span',
    icon: serviceIcon(at.service, at.technology, color)
  }));
  const edges = [...graph.edges.values()].map(({ id, source, target }) => ({
    id,
    source,
    target,
    name: graph.nodes.get(source)!.at.service + ' → ' + graph.nodes.get(target)!.at.service,
    status: 'unknown'
  }));
  return { nodes, edges, structure: JSON.stringify([nodes.map(n => n.id).sort(), edges.map(edge => edge.id).sort()]) };
}

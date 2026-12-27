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

import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ServiceMapPanelScope } from '@/shared/navigation/service-map-panel';
import type { ExactTimeWindow } from '@/shared/query-context';
import { projectServiceMap } from '../model/service-map-projection';
import { resolveTopologyInspectorSelection } from '../model/topology-inspector-model';
import { serviceMapPath } from '../navigation/service-map-handoff';
import {
  emptyTopologyInteraction,
  type TopologyInteraction,
  type TopologyPresentation
} from '../model/topology-view-model';
import { TopologyCanvas, type TopologyCanvasHandle, type TopologyCanvasRuntimeState } from './topology-canvas';
import { ServiceMapGroups } from './service-map-groups';
import { TopologyCanvasControls } from './topology-canvas-controls';
import { MapSummary } from './service-map-summary';
import { useMapPaths } from './use-map-paths';
import styles from './embedded-service-map.module.css';

export type EmbeddedMapProps = {
  scope: ServiceMapPanelScope;
  window: ExactTimeWindow;
  timeZone?: string | undefined;
  revision: number;
  editing: boolean;
};
type MapContentProps = EmbeddedMapProps & {
  presentation: TopologyPresentation;
  loading: boolean;
  refresh: () => void;
  moreRelations?: (() => void) | undefined;
  failure?: string | undefined;
};
export function MapContent(props: MapContentProps) {
  const { scope, window, timeZone, editing, presentation, loading, refresh } = props;
  const { t } = useTranslation();
  const ref = useRef<TopologyCanvasHandle>(null);
  const viewport = usePanelViewport(ref);

  const [state, setState] = useState<TopologyCanvasRuntimeState>({ kind: 'loading' });
  const [scale, setScale] = useState(1);
  const { view, select, hover } = useMapSelection();
  const query = { ...scope, depth: scope.depth ?? 1, window, ...(timeZone && { timeZone }) } as const;
  const paths = useMapPaths(query, Boolean(scope.search));
  const { graph, visible } = useVisibleMap(presentation, scope, paths.expanded);
  const item = resolveTopologyInspectorSelection(view.selected, visible);
  return (
    <div className={styles.panel} data-service-map-panel="">
      <div ref={viewport} className={styles.canvas}>
        <TopologyCanvas
          ref={ref}
          presentation={visible}
          interaction={view}
          onNodeSelect={nodeId => select({ kind: 'node', nodeId })}
          onEdgeSelect={edgeId => select({ kind: 'edge', edgeId })}
          onClearSelection={() => select({ kind: 'none' })}
          onNodeHover={nodeId => hover(nodeId ? { kind: 'node', nodeId } : { kind: 'none' })}
          onEdgeHover={edgeId => hover(edgeId ? { kind: 'edge', edgeId } : { kind: 'none' })}
          onRuntimeStateChange={setState}
          onScaleChange={setScale}
        />
        <TopologyCanvasControls
          embedded
          scale={scale}
          refreshing={loading}
          onRefresh={refresh}
          onFit={() => ref.current?.fit()}
          onZoomIn={() => ref.current?.zoomIn()}
          onZoomOut={() => ref.current?.zoomOut()}
        />
        {!graph.nodes.length && <span role="status">{t('serviceMap.noMatch')}</span>}
        {state.kind === 'failure' && <span role="alert">{t('topology.evidence.error')}</span>}
      </div>
      <MapSummary
        {...props}
        presentation={visible}
        item={item}
        groups={
          <ServiceMapGroups
            groupBy={scope.groupBy}
            nodes={graph.nodes}
            selected={view.selected}
            select={nodeId => select({ kind: 'node', nodeId })}
          />
        }
        hidden={graph.hidden}
        paths={paths}
        href={editing ? undefined : serviceMapPath(query, view.selected)}
      />
    </div>
  );
}

// Selecting a node wraps the footer on a small dashboard and changes the available height.
// Fit after the renderer resizes its buffers. Keep operator zoom on ordinary redraws.
function usePanelViewport(handle: React.RefObject<TopologyCanvasHandle | null>) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!box.current || typeof ResizeObserver === 'undefined') return;
    let size: string | undefined;
    let frame: number | undefined;
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      const next = width + 'x' + height;
      if (size && size !== next && width && height) {
        if (frame !== undefined) cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => handle.current?.fit());
      }
      size = next;
    });
    observer.observe(box.current);
    return () => {
      observer.disconnect();
      if (frame !== undefined) cancelAnimationFrame(frame);
    };
  }, [handle]);
  return box;
}

function useVisibleMap(presentation: TopologyPresentation, scope: ServiceMapPanelScope, expanded: boolean) {
  const graph = useMemo(
    () => projectServiceMap(presentation.graph, scope, expanded),
    [presentation.graph, scope, expanded]
  );
  const visible = useMemo(
    () => ({
      ...presentation,
      graph,
      graphStructureKey: JSON.stringify([presentation.graphStructureKey, graph.nodes.map(n => n.id)])
    }),
    [presentation, graph]
  );
  return { graph, visible };
}

function useMapSelection() {
  const [view, setView] = useState<TopologyInteraction>(emptyTopologyInteraction);
  const select = (selected: TopologyInteraction['selected']) => setView(v => ({ ...v, selected }));
  const hover = (next: TopologyInteraction['hover']) => setView(v => ({ ...v, hover: next }));
  return { view, select, hover };
}

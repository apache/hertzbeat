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

import { useZoom } from '@hertzbeat/service-map-canvas';
import type { CanvasNode, Transform } from '@hertzbeat/service-map-canvas';
import { useTranslation } from 'react-i18next';
import { overviewClusters } from './service-map-clusters';
import { MapCallPath } from './map-call-path';
import { mapCallShapes } from './map-call-shape';
import { placeCallControls } from './map-call-controls';
import { visibleCallErrorLabels } from './map-call-labels';
import { mapHealthDescription } from './map-health';
import { targetInteractions, type MapTarget } from './map-target-interactions';
import { resolveTopologyNodeIcon } from './service-icon';
import { Button, theme } from 'antd';
import { forwardRef, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ForwardedRef } from 'react';

import styles from './perses-service-map.module.css';
import { revealKey, useCenteredResize } from './use-centered-resize';

import {
  activeNeighborhood,
  fitServiceMap,
  layoutServiceMap,
  nodeBounds,
  type PlacedNode,
  type MapNode,
  type MapEdge
} from './service-map-layout';
export type { MapTarget } from './map-target-interactions';
export type ServiceMapHandle = { fit: () => void; zoomIn: () => void; zoomOut: () => void };
type Props = {
  nodes: MapNode[];
  edges: MapEdge[];
  structure: string;
  center?: string | undefined;
  occluded?: number | undefined;
  viewportKey?: string;
  cameraKey?: string | undefined;
  selected?: MapTarget | undefined;
  hovered?: MapTarget | undefined;
  label: string;
  onSelect: (target: MapTarget | null) => void;
  onHover: (target: MapTarget | null) => void;
  onReady: () => void;
  onScale: (scale: number) => void;
};

// Retain the last few inspected maps for trace → Back. Dashboard panels keep their own viewport.
const views = new Map<string, { view: Transform; width: number; height: number; selection: string }>();

function usePositions(nodes: MapNode[], edges: MapEdge[], structure: string, center?: string) {
  const [cached, setCached] = useState(() => ({ structure, positioned: layoutServiceMap(nodes, edges, center) }));
  if (cached.structure === structure) return cached.positioned;
  const positioned = layoutServiceMap(nodes, edges, center);
  setCached({ structure, positioned });
  return positioned;
}

function useMapViewport(
  positioned: CanvasNode[],
  structure: string,
  viewportKey: string | undefined,
  onScale: Props['onScale'],
  ref: ForwardedRef<ServiceMapHandle>,
  edges: MapEdge[],
  grouped: boolean,
  occluded: number,
  selected: MapTarget | undefined
) {
  const host = useRef<HTMLDivElement>(null);
  const { restoreView, zoomIn, zoomOut, scale, transform, svgRef, containerRef } = useZoom({
    interactionMode: 'view'
  });
  const savedKey = viewportKey ? viewportKey + '|' + structure : undefined;
  const fit = () => {
    const frame = host.current;
    if (!frame || !positioned.length || !frame.clientWidth || !frame.clientHeight) return;
    restoreView(fitServiceMap(positioned, Math.max(80, frame.clientWidth - occluded), frame.clientHeight, grouped));
  };
  useImperativeHandle(ref, () => ({ fit, zoomIn, zoomOut }));
  const initialized = useRef<string>();
  const revealed = useRef<string>();
  useLayoutEffect(() => {
    if (initialized.current === structure) return;
    initialized.current = structure;
    const saved = savedKey ? views.get(savedKey) : undefined;
    const frame = host.current;
    if (saved && frame && saved.width === frame.clientWidth - occluded && saved.height === frame.clientHeight) {
      revealed.current = saved.selection;
      restoreView(saved.view);
    } else {
      // Fitting is synchronous with the zoom controller, but React publishes its transform on the next render.
      // Revealing this same selection against the old identity matrix would undo the fit.
      revealed.current = revealKey(selected, occluded);
      fit();
    }
  });
  useEffect(() => {
    onScale(scale);
    const frame = host.current;
    if (savedKey && frame) {
      views.set(savedKey, {
        view: transform,
        width: frame.clientWidth - occluded,
        height: frame.clientHeight,
        selection: revealKey(selected, occluded)
      });
      if (views.size > 8) views.delete(views.keys().next().value!);
    }
  }, [onScale, savedKey, scale, transform, selected, occluded]);
  useCenteredResize(host, transform, restoreView, { positioned, edges, grouped, occluded, selected }, revealed);
  return { host, containerRef, svgRef, transform };
}

function visibleLabels(
  nodes: CanvasNode[],
  edges: MapEdge[],
  scale: number,
  selectedNode?: string,
  hoveredNode?: string
) {
  const degree = new Map<string, number>();
  for (const edge of edges) {
    degree.set(edge.source, (degree.get(edge.source) ?? 0) + 1);
    degree.set(edge.target, (degree.get(edge.target) ?? 0) + 1);
  }
  function priority(node: CanvasNode) {
    if (hoveredNode === node.id) return Infinity;
    if (selectedNode === node.id) return Number.MAX_SAFE_INTEGER;
    return degree.get(node.id) ?? 0;
  }
  const boxes: { x: number; y: number; half: number }[] = [];
  const visible = new Set<string>();
  for (const node of [...nodes].sort((a, b) => priority(b) - priority(a))) {
    const x = node.position.x * scale;
    const y = node.position.y * scale;
    const half = Math.max(20, Array.from(node.label).length * 4 + 6);
    if (boxes.some(box => Math.abs(y - box.y) < 16 && Math.abs(x - box.x) < half + box.half)) continue;
    boxes.push({ x, y, half });
    visible.add(node.id);
  }
  return visible;
}

const groupViews = new Map<string, Set<string>>();
function useDisplayGraph(input: Props) {
  const { t } = useTranslation();
  const { token } = theme.useToken();
  const key = input.viewportKey;
  const [expanded, setExpandedState] = useState<Set<string>>(() =>
    key ? (groupViews.get(key) ?? new Set()) : new Set()
  );
  const setExpanded = (next: Set<string>) => {
    setExpandedState(next);
    if (key) {
      groupViews.set(key, next);
      if (groupViews.size > 12) groupViews.delete(groupViews.keys().next().value!);
    }
  };
  const big = !input.center && input.nodes.length > (input.nodes.some(n => n.group) ? 12 : 24);
  const graph = useMemo(
    () =>
      big
        ? overviewClusters(
            input.nodes,
            input.edges,
            expanded,
            input.selected,
            t('serviceMap.otherServices'),
            resolveTopologyNodeIcon('application', token.colorPrimary).iconSrc
          )
        : undefined,
    [big, input.nodes, input.edges, expanded, input.selected, t, token.colorPrimary]
  );
  const openGroups = (ids: string[]) => setExpanded(new Set([...expanded, ...ids]));
  function select(target: MapTarget | null) {
    if (target && graph?.groups.has(target.id)) return openGroups([target.id]);
    const bundle = target?.kind === 'edge' ? graph?.edges.find(e => e.id === target.id)?.groups : undefined;
    if (bundle) return openGroups(bundle);
    input.onSelect(target);
  }
  function hover(target: MapTarget | null) {
    if (target && (graph?.groups.has(target.id) || target.id.startsWith('bundle/'))) input.onHover(null);
    else input.onHover(target);
  }
  const props = graph
    ? {
        ...input,
        nodes: graph.nodes,
        edges: graph.edges,
        structure: JSON.stringify([input.structure, graph.nodes.map(n => n.id)]),
        cameraKey: input.cameraKey ? JSON.stringify([input.cameraKey, [...expanded].sort()]) : undefined,
        onSelect: select,
        onHover: hover
      }
    : input;
  return { props, groups: graph?.groups, expanded, setExpanded };
}
export const PersesServiceMap = forwardRef<ServiceMapHandle, Props>(function PersesServiceMap(input, ref) {
  const { t } = useTranslation();
  const { props, groups, expanded, setExpanded } = useDisplayGraph(input);
  const { edges, label, onSelect } = props;
  const scene = useMapScene(props, ref);
  const { host, containerRef, svgRef, transform, positioned, metadata, color, targetProps, labels, token } = scene;
  return (
    <div className={styles.host} ref={host} data-renderer="perses-canvas">
      <div className={styles.surface} ref={containerRef}>
        <svg
          width="100%"
          height="100%"
          ref={svgRef}
          role="group"
          aria-label={label}
          onClick={event => {
            if (event.target === event.currentTarget) onSelect(null);
          }}
        >
          <g fontSize={13} transform={`translate(${transform.x}, ${transform.y}) scale(${transform.k})`}>
            <GroupBackdrops nodes={positioned} metadata={metadata} scale={transform.k} />
            <MapEdges scene={scene} edges={edges} />
            <MapNodes
              positioned={positioned}
              metadata={metadata}
              scale={transform.k}
              labels={labels}
              fill={token.colorBgContainer}
              color={color}
              targetProps={targetProps}
            />
          </g>
        </svg>
      </div>
      {groups && groups.size > 0 && (
        <Button
          className={styles.clusterToggle ?? ''}
          size="small"
          onClick={() => setExpanded(expanded.size ? new Set() : new Set(groups.keys()))}
        >
          {t(expanded.size ? 'serviceMap.collapseGroups' : 'serviceMap.expandGroups')}
        </Button>
      )}
    </div>
  );
});

function GroupBackdrops({
  nodes,
  metadata,
  scale
}: {
  nodes: CanvasNode[];
  metadata: Map<string, MapNode>;
  scale: number;
}) {
  const groups = new Map<string, CanvasNode[]>();
  for (const node of nodes) {
    const name = metadata.get(node.id)?.group;
    if (!name) continue;
    const group = groups.get(name) ?? [];
    group.push(node);
    groups.set(name, group);
  }
  return (
    <g className={styles.groups} pointerEvents="none">
      {[...groups].map(([name, items]) => {
        const b = nodeBounds(items);
        return (
          <g key={name}>
            <rect x={b.minX - 15} y={b.minY - 25} width={b.maxX - b.minX + 30} height={b.maxY - b.minY + 40} rx={20} />
            <text x={b.minX} y={b.minY - 7} style={{ fontSize: Math.max(12, 11 / scale) }}>
              {name}
            </text>
          </g>
        );
      })}
    </g>
  );
}

function MapNodes({
  positioned,
  metadata,
  labels,
  fill,
  scale,
  color,
  targetProps
}: {
  positioned: PlacedNode[];
  metadata: Map<string, MapNode>;
  labels: Set<string>;
  fill: string;
  scale: number;
} & ReturnType<typeof targetInteractions>) {
  const { t } = useTranslation();
  return (
    <>
      {positioned.map(node => {
        const data = metadata.get(node.id)!;
        const stroke = color('node', data.health ?? data.status, data.health ? 'runtime-health' : 'graph-status');
        const health = data.health ? mapHealthDescription(t, data.health) : undefined;
        return (
          <g
            key={node.id}
            {...targetProps('node', node.id, data.name, health)}
            transform={`translate(${node.position.x},${node.position.y})`}
          >
            <title>
              {data.name}
              {health ? ' · ' + health : ''}
              {data.detail ? ' · ' + data.detail : ''}
              {data.members ? ' · ' + data.members : ''}
            </title>
            <ServiceDisc
              node={node}
              data={data}
              showLabel={labels.has(node.id)}
              scale={scale}
              fill={fill}
              stroke={stroke}
            />
          </g>
        );
      })}
    </>
  );
}

function useMapScene(
  {
    nodes,
    edges,
    structure,
    viewportKey,
    cameraKey,
    center,
    occluded = 0,
    selected,
    hovered,
    onSelect,
    onHover,
    onReady,
    onScale
  }: Props,
  ref: ForwardedRef<ServiceMapHandle>
) {
  const { token } = theme.useToken();
  const uid = useId().replaceAll(':', '');
  const { nodes: positioned, bends } = usePositions(nodes, edges, structure, center);
  const byId = useMemo(() => new Map(positioned.map(node => [node.id, node])), [positioned]);
  const metadata = useMemo(() => new Map(nodes.map(node => [node.id, node])), [nodes]);
  const viewport = useMapViewport(
    positioned,
    cameraKey ?? structure,
    viewportKey,
    onScale,
    ref,
    edges,
    nodes.some(n => Boolean(n.group)),
    occluded,
    selected
  );
  const selectedNode = selected?.kind === 'node' ? selected.id : undefined;
  const hoveredNode = hovered?.kind === 'node' ? hovered.id : undefined;
  const labels = useMemo(
    () => visibleLabels(positioned, edges, viewport.transform.k, selectedNode, hoveredNode),
    [positioned, edges, viewport.transform.k, selectedNode, hoveredNode]
  );
  useEffect(onReady, [onReady]);
  const active = hovered ?? selected;
  const neighbors = useMemo(
    () => activeNeighborhood(edges, active?.kind, active?.id),
    [edges, active?.kind, active?.id]
  );
  const { color, targetProps } = targetInteractions(token, selected, hovered, onSelect, onHover, neighbors);
  return {
    ...viewport,
    positioned,
    metadata,
    color,
    targetProps,
    labels,
    byId,
    token,
    uid,
    bends
  };
}

function useCallEdgeEntries(edges: MapEdge[], scene: ReturnType<typeof useMapScene>) {
  const { byId, targetProps, bends, transform, positioned, labels } = scene;
  const { t } = useTranslation();
  const calls = useMemo(() => mapCallShapes(edges, byId, bends), [edges, byId, bends]);
  const targets = useMemo(() => {
    const ordered = [...calls].sort((a, b) => (b.edge.errors ?? 0) - (a.edge.errors ?? 0));
    const positions = placeCallControls(
      ordered.map(call => call.shape.controlPoints),
      positioned,
      transform.k,
      labels
    );
    return new Map(ordered.map((call, index) => [call.edge.id, positions[index]!]));
  }, [calls, positioned, transform.k, labels]);
  return calls.map(call => {
    const { edge } = call;
    const errors = edge.errors ? t('serviceMap.errorsOnEdge', { count: edge.errors }) : undefined;
    const title = errors ? edge.name + ' · ' + errors : edge.name;
    const {
      role,
      tabIndex,
      'aria-label': name,
      'aria-pressed': pressed,
      'data-map-kind': kind,
      'data-map-id': id,
      onKeyDown,
      ...pointer
    } = targetProps('edge', edge.id, edge.name);
    return {
      ...call,
      errors,
      title,
      pointer,
      role,
      tabIndex,
      name,
      pressed,
      kind,
      id,
      onKeyDown,
      target: targets.get(edge.id)!
    };
  });
}

function visibleErrorBadges(entries: ReturnType<typeof useCallEdgeEntries>, scale: number, keyboardEdge?: string) {
  return visibleCallErrorLabels(
    entries.flatMap(({ edge, shape, focused, errors, pressed, pointer }) =>
      errors
        ? [
            {
              id: edge.id,
              text: focused ? String(edge.errors) : errors,
              point: shape.label,
              errors: edge.errors ?? 0,
              priority: keyboardEdge === edge.id || pointer['data-hovered'] ? 2 : pressed ? 1 : 0
            }
          ]
        : []
    ),
    scale
  );
}

function MapEdges({ edges, scene }: { edges: MapEdge[]; scene: ReturnType<typeof useMapScene> }) {
  const { color, uid, transform } = scene;
  const [keyboardEdge, setKeyboardEdge] = useState<string>();
  const entries = useCallEdgeEntries(edges, scene);
  const badges = visibleErrorBadges(entries, transform.k, keyboardEdge);
  return (
    <>
      {entries.map(({ edge, shape, errors, title, pointer, pressed, target }, i) => (
        <g
          key={edge.id}
          {...pointer}
          data-call-path
          data-selected={pressed}
          data-keyboard-focus={keyboardEdge === edge.id}
          data-inferred-bundle={Boolean(edge.groups)}
        >
          <title>{title}</title>
          <MapCallPath
            shape={shape}
            ink={color('edge', edge.status, 'graph-status')}
            prefix={uid + '-' + i}
            error={Boolean(errors)}
            badge={badges.get(edge.id)}
            scale={transform.k}
            bundle={Boolean(edge.groups)}
            locator={target}
          />
        </g>
      ))}
      {entries.map(({ edge, pointer, role, tabIndex, name, pressed, kind, id, onKeyDown, title, target }) => (
        <circle
          key={edge.id}
          role={role}
          tabIndex={tabIndex}
          aria-label={name}
          aria-pressed={pressed}
          data-map-control={edge.id}
          data-map-kind={kind}
          data-map-id={id}
          className={styles.edgeControl}
          data-offset={target.origin ? 'true' : undefined}
          style={{ color: color('edge', edge.status, 'graph-status') }}
          onClick={pointer.onClick}
          onMouseEnter={pointer.onMouseEnter}
          onMouseLeave={pointer.onMouseLeave}
          onKeyDown={onKeyDown}
          onFocus={event => setKeyboardEdge(event.currentTarget.matches(':focus-visible') ? edge.id : undefined)}
          onBlur={() => setKeyboardEdge(undefined)}
          cx={target.x}
          cy={target.y}
          r={target.radius}
          fill="transparent"
          pointerEvents={target.keyboardOnly ? 'none' : 'all'}
        >
          <title>{title}</title>
        </circle>
      ))}
    </>
  );
}

function discLabel(node: PlacedNode, fontSize: number) {
  const distance = node.width / 2 + 7;
  if (node.fanSide === 'left') return { x: -distance, y: 0, dy: '0.35em', textAnchor: 'end' as const };
  if (node.fanSide === 'right') return { x: distance, y: 0, dy: '0.35em', textAnchor: 'start' as const };
  return { x: 0, y: distance + fontSize, dy: 0, textAnchor: 'middle' as const };
}

function ServiceDisc({
  node,
  data,
  showLabel,
  scale,
  fill,
  stroke
}: {
  data: MapNode;
  showLabel: boolean;
  node: PlacedNode;
  scale: number;
  fill: string;
  stroke: string;
}) {
  const r = node.width / 2;
  const iconSize = node.fanSide ? r * 1.18 : 30;
  const fontSize = Math.max(13, 12 / scale);
  return (
    <>
      {node.fanSide === 'center' && (
        <g className={styles.centerRings} pointerEvents="none">
          <circle r={r + 18} />
          <circle r={r + 9} />
        </g>
      )}
      <circle r={r} fill={fill} className={styles.disc} />
      {showLabel && (
        <text {...discLabel(node, fontSize)} style={{ fontSize }}>
          {data.name}
        </text>
      )}
      <circle r={r + 4} fill="none" className={styles.nodeHalo} />
      <circle
        r={r}
        fill="none"
        stroke={stroke}
        strokeWidth={data.inferred ? 2 : 3}
        strokeDasharray={data.inferred ? '3 3' : undefined}
      />
      <image
        x={-iconSize / 2}
        y={-iconSize / 2}
        width={iconSize}
        height={iconSize}
        href={data.icon}
        pointerEvents="none"
      />
      {data.members && (
        <g className={styles.memberCount} transform="translate(20,-17)">
          <circle r={10} />
          <text textAnchor="middle" dy=".34em">
            {data.members}
          </text>
        </g>
      )}
    </>
  );
}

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

import type { TopologyG6Graph, TopologyG6GraphRef, TopologyG6InputRef } from './topology-g6-runtime-contract';

export const topologyZoomRange = [0.35, 2] as const;
const [defaultMinimum, maximum] = topologyZoomRange;
export type TopologyViewport = { zoom: number; position: [number, number]; minimum: number };
export type ScaleSuppressions = WeakMap<TopologyG6Graph, number>;

export function fitTopologyGraph(
  graphRef: TopologyG6GraphRef,
  input: TopologyG6InputRef,
  suppressions: ScaleSuppressions
) {
  const graph = graphRef.current;
  if (!graph) return;
  suppressScaleEvents(suppressions, graph);
  void fitWithinMaxScale(graph, input, true)
    .then(() => settleFit(graphRef, input, suppressions, graph))
    .catch(() => failFit(graphRef, input, suppressions, graph));
}

export function zoomTopologyGraph(graphRef: TopologyG6GraphRef, input: TopologyG6InputRef, factor: number) {
  const graph = graphRef.current;
  if (!graph) return;
  const current = graph.getZoom();
  if (!Number.isFinite(current)) {
    publishState(input, 'failure');
    return;
  }
  void graph
    .zoomTo(clampScale(current * factor, graph.getZoomRange()?.[0]), false)
    .then(() => {
      if (graphRef.current === graph) publishState(input, 'ready');
    })
    .catch(() => {
      if (graphRef.current === graph) publishState(input, 'failure');
    });
}

export function publishTopologyScale(graph: TopologyG6Graph, input: TopologyG6InputRef) {
  const scale = graph.getZoom();
  if (Number.isFinite(scale)) input.current.callbacks.onScaleChange(scale);
}

export function scaleEventsSuppressed(suppressions: ScaleSuppressions, graph: TopologyG6Graph) {
  return suppressions.has(graph);
}

export function readTopologyViewport(graph: TopologyG6Graph, input?: TopologyG6InputRef): TopologyViewport | undefined {
  const zoom = graph.getZoom();
  const adaptive = input?.current.callbacks.getFitPadding;
  const minimum = adaptive ? (graph.getZoomRange()?.[0] ?? defaultMinimum) : defaultMinimum;
  const position = adaptive ? callMapTranslation(graph) : graph.getPosition();
  const x = position[0];
  const y = position[1];
  if (typeof x !== 'number' || typeof y !== 'number' || ![zoom, x, y].every(Number.isFinite)) return undefined;
  return { zoom: clampScale(zoom, minimum), position: [x, y], minimum };
}

// G6 translateTo expects a pixel offset from the canvas center, even when the graph is zoomed out.
function callMapTranslation(graph: TopologyG6Graph) {
  const center = graph.getCanvasCenter();
  const point = graph.getViewportByCanvas(center);
  return [point[0] - center[0], point[1] - center[1]];
}

export async function restoreOrFitTopologyGraph(
  graph: TopologyG6Graph,
  viewport: TopologyViewport | undefined,
  input: TopologyG6InputRef
) {
  if (!viewport) {
    await fitWithinMaxScale(graph, input, false);
    return;
  }
  const { getFitPadding } = input.current.callbacks;
  if (getFitPadding && viewport.minimum < defaultMinimum) {
    const minimum = callMapMinimum(graph, getFitPadding(), true) ?? defaultMinimum;
    // A smaller replacement can regain its normal limit without moving an already zoomed-out view.
    graph.setZoomRange([Math.min(viewport.zoom, Math.max(viewport.minimum, minimum)), maximum]);
  }
  await graph.zoomTo(viewport.zoom, false);
  await graph.translateTo(viewport.position, false);
}

function callMapMinimum(graph: TopologyG6Graph, padding: readonly [number, number], manual: boolean) {
  const [width, height] = graph.getSize();
  const { min, max } = graph.getCanvas().getBounds();
  const innerWidth = width - 2 * padding[1];
  const innerHeight = height - 2 * padding[0];
  const graphWidth = max[0] - min[0];
  const graphHeight = max[1] - min[1];
  if (![innerWidth, innerHeight, graphWidth, graphHeight].every(n => Number.isFinite(n) && n > 0)) return;

  const fit = Math.min(innerWidth / graphWidth, innerHeight / graphHeight);
  // Below 20% a 64-unit node is under 13px. Leave that overview to an explicit fit.
  return !manual && fit < 0.2 ? defaultMinimum : Math.max(0.01, Math.min(defaultMinimum, fit));
}

async function fitWithinMaxScale(graph: TopologyG6Graph, input: TopologyG6InputRef, manual: boolean) {
  const padding = input.current.callbacks.getFitPadding?.();
  const previous = padding && graph.getZoomRange();
  if (padding) {
    const minimum = callMapMinimum(graph, padding, manual);
    if (minimum === undefined) return;
    graph.setOptions({ padding: [...padding] });
    graph.setZoomRange([minimum, maximum]);
  }
  try {
    await graph.fitView({ direction: 'both', when: 'always' }, false);
    const scale = graph.getZoom();
    if (!Number.isFinite(scale)) throw new Error('Invalid graph scale after fit.');
    if (scale > 1) await graph.zoomTo(1, false);
  } catch (error) {
    if (previous && !graph.destroyed) graph.setZoomRange(previous);
    throw error;
  }
}

function settleFit(
  graphRef: TopologyG6GraphRef,
  input: TopologyG6InputRef,
  suppressions: ScaleSuppressions,
  graph: TopologyG6Graph
) {
  const settled = releaseScaleEvents(suppressions, graph);
  if (graphRef.current === graph && settled) {
    publishTopologyScale(graph, input);
    publishState(input, 'ready');
  }
}

function failFit(
  graphRef: TopologyG6GraphRef,
  input: TopologyG6InputRef,
  suppressions: ScaleSuppressions,
  graph: TopologyG6Graph
) {
  releaseScaleEvents(suppressions, graph);
  if (graphRef.current === graph) publishState(input, 'failure');
}

function clampScale(scale: number, minimum: number = defaultMinimum) {
  return Math.min(maximum, Math.max(minimum, scale));
}

function suppressScaleEvents(suppressions: ScaleSuppressions, graph: TopologyG6Graph) {
  suppressions.set(graph, (suppressions.get(graph) ?? 0) + 1);
}

function releaseScaleEvents(suppressions: ScaleSuppressions, graph: TopologyG6Graph) {
  const remaining = (suppressions.get(graph) ?? 1) - 1;
  if (remaining > 0) {
    suppressions.set(graph, remaining);
    return false;
  }
  suppressions.delete(graph);
  return true;
}

function publishState(input: TopologyG6InputRef, kind: 'ready' | 'failure') {
  input.current.callbacks.onRuntimeStateChange({ kind });
}

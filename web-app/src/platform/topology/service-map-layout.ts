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

import dagre from '@dagrejs/dagre';
import { layoutGraph, type CanvasEdge, type CanvasNode, type Transform } from '@hertzbeat/service-map-canvas';

export type MapNode = {
  id: string;
  name: string;
  icon: string;
  status: string;
  health?: string | undefined;
  group?: string | undefined;
  owner?: string | undefined;
  inferred?: boolean;
  members?: number;
  detail?: string | undefined;
};
export type MapEdge = CanvasEdge & { name: string; status: string; errors?: number | null; groups?: string[] };
export type PlacedNode = CanvasNode & { fanSide?: 'left' | 'center' | 'right' };
type Box = { minX: number; maxX: number; minY: number; maxY: number };
const widths = new Map<string, number>();
let context: CanvasRenderingContext2D | null | undefined;

export function labelWidth(text: string) {
  if (widths.has(text)) return widths.get(text)!;
  if (context === undefined) context = document.createElement('canvas').getContext('2d');
  if (context) context.font = '500 13px ' + getComputedStyle(document.body).fontFamily;
  const width = context?.measureText(text).width || Array.from(text).length * 8;
  if (widths.size > 1024) widths.clear();
  widths.set(text, width);
  return width;
}

export function nodeBounds(nodes: PlacedNode[], scale = 1): Box {
  const bounds = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
  for (const node of nodes) {
    const { x, y } = node.position;
    const radius = node.width / 2;
    const name = labelWidth(node.label) * Math.max(1, 12 / (13 * scale));
    const half = Math.max(radius + 6, name / 2 + 5);
    const side = node.fanSide;
    const left = side === 'left' ? radius + 10 + name : side === 'right' ? radius + 6 : half;
    const right = side === 'right' ? radius + 10 + name : side === 'left' ? radius + 6 : half;
    const halo = side === 'center' ? radius + 19 : radius + 7;
    bounds.minX = Math.min(bounds.minX, x - Math.max(left, halo));
    bounds.maxX = Math.max(bounds.maxX, x + Math.max(right, halo));
    bounds.minY = Math.min(bounds.minY, y - halo);
    bounds.maxY = Math.max(
      bounds.maxY,
      y + (side === 'left' || side === 'right' ? halo : Math.max(halo, radius + 9 + 16 / scale))
    );
  }
  return bounds;
}

function positionFan(nodes: CanvasNode[], edges: MapEdge[], center: string): PlacedNode[] {
  const incoming = new Set(edges.filter(e => e.target === center).map(e => e.source));
  const hub = nodes.find(n => n.id === center);
  if (!hub) return nodes;
  const placed: PlacedNode[] = [{ ...hub, width: 50, height: 50, fanSide: 'center' }];
  const largestSide = Math.max(incoming.size, nodes.length - 1 - incoming.size);
  const radius = Math.max(179, Math.min(362, (largestSide - 1) * 27));
  for (const side of ['left', 'right'] as const) {
    const left = side === 'left';
    const peers = nodes
      .filter(n => n.id !== center && incoming.has(n.id) === left)
      .sort((a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id));
    peers.forEach((n, index) => {
      const offset = index - (peers.length - 1) / 2;
      const spread = (2 * offset) / Math.max(3, peers.length - 1);
      const x = radius * (1 - 0.29 * spread * spread);
      placed.push({ ...n, width: 36, height: 36, fanSide: side, position: { x: left ? -x : x, y: offset * 57 } });
    });
  }
  return placed;
}

function fanBends(nodes: PlacedNode[], edges: MapEdge[]) {
  const placed = new Map(nodes.map(n => [n.id, n]));
  const directions = new Set(edges.map(e => JSON.stringify([e.source, e.target])));
  const bends = new Map<string, { x: number; y: number }[]>();
  for (const e of edges) {
    const from = placed.get(e.source),
      to = placed.get(e.target);
    if (!from || !to || from.id === to.id) continue;
    const dx = to.position.x - from.position.x;
    // Reciprocal RPCs keep independent arrowheads and hit targets on the same side of the hub.
    const offset = directions.has(JSON.stringify([e.target, e.source])) ? Math.sign(dx) * 22 : 0;
    const outward = from.fanSide === 'center';
    const hub = outward ? from.position : to.position;
    const peer = outward ? to.position : from.position;
    const span = peer.x - hub.x;
    const nearHub = { x: hub.x + span * 0.48, y: hub.y + offset };
    const nearPeer = { x: hub.x + span * 0.86, y: hub.y + (peer.y - hub.y) * 0.47 + offset };
    bends.set(e.id, outward ? [nearHub, nearPeer] : [nearPeer, nearHub]);
  }
  return bends;
}

function positionServiceMap(items: MapNode[], edges: MapEdge[], center?: string): PlacedNode[] {
  const nodes: PlacedNode[] = items.map(n => ({
    id: n.id,
    kind: 'icon',
    icon: '',
    width: 46,
    height: 46,
    label: n.name,
    labelPosition: 'below',
    position: { x: 0, y: 0 }
  }));
  if (center) return positionFan(nodes, edges, center);
  if (!items.some(n => n.group)) return layoutGraph(nodes, edges);
  const groups = new Map<string, CanvasNode[]>();
  items.forEach((item, i) => {
    const key = item.group ?? '';
    const group = groups.get(key) ?? [];
    group.push(nodes[i]!);
    groups.set(key, group);
  });
  let x = 0,
    y = 0,
    rowHeight = 0;
  const columns = Math.ceil(Math.sqrt(groups.size));
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([, group], i) => {
      if (i && i % columns === 0) {
        x = 0;
        y += rowHeight + 90;
        rowHeight = 0;
      }
      const placed = layoutGraph(group, edges),
        box = nodeBounds(placed);
      const left = x - box.minX,
        top = y - box.minY;
      x += box.maxX - box.minX + 96;
      rowHeight = Math.max(rowHeight, box.maxY - box.minY);
      return placed.map(n => ({ ...n, position: { x: n.position.x + left, y: n.position.y + top } }));
    });
}

export function fitServiceMap(nodes: PlacedNode[], width: number, height: number, grouped: boolean): Transform {
  if (!nodes.length) return { k: 1, x: width / 2, y: height / 2 };
  if (nodes.some(n => n.fanSide)) {
    // Side labels retain a minimum screen font. Fit their actual extent at the chosen zoom.
    let low = 0.05,
      high = 1;
    for (let i = 0; i < 12; i++) {
      const k = (low + high) / 2;
      const box = nodeBounds(nodes, k);
      if ((box.maxX - box.minX) * k <= width - 20 && (box.maxY - box.minY) * k <= height - 30) low = k;
      else high = k;
    }
    const k = low > 0.999 ? 1 : low;
    const box = nodeBounds(nodes, k);
    return { k, x: (width - (box.minX + box.maxX) * k) / 2, y: (height - (box.minY + box.maxY) * k) / 2 };
  }
  const b = nodeBounds(nodes),
    pad = grouped ? 38 : 12;
  const k = Math.max(
    0.05,
    Math.min(1, (width - 32) / (b.maxX - b.minX + 2 * pad), (height - 24) / (b.maxY - b.minY + 2 * pad))
  );
  return { k, x: width / 2 - ((b.minX + b.maxX) * k) / 2, y: height / 2 - ((b.minY + b.maxY) * k) / 2 };
}

export function activeNeighborhood(edges: MapEdge[], kind: string | undefined, id: string | undefined) {
  const active = new Set<string>();
  if (!id) return active;
  active.add(id);
  for (const edge of edges)
    if (kind === 'edge' ? edge.id === id : edge.source === id || edge.target === id) {
      active.add(edge.id);
      active.add(edge.source);
      active.add(edge.target);
    }
  return active;
}

export function layoutServiceMap(items: MapNode[], edges: MapEdge[], center?: string) {
  const bends = new Map<string, { x: number; y: number }[]>();
  if (center) {
    const nodes = positionServiceMap(items, edges, center);
    return { nodes, bends: fanBends(nodes, edges) };
  }
  if (items.some(n => n.group) || items.length < 2 || edges.length > 300 || items.some(n => n.members)) {
    return { nodes: positionServiceMap(items, edges, center), bends };
  }
  const graph = new dagre.graphlib.Graph({ multigraph: true }).setGraph({
    rankdir: 'LR',
    nodesep: 24,
    ranksep: 48,
    edgesep: 18
  });
  for (const node of [...items].sort((a, b) => a.id.localeCompare(b.id))) {
    graph.setNode(node.id, { width: Math.max(62, labelWidth(node.name) + 16), height: 72 });
  }
  for (const e of [...edges].sort((a, b) => a.id.localeCompare(b.id))) graph.setEdge(e.source, e.target, {}, e.id);
  dagre.layout(graph);
  for (const edge of graph.edges()) bends.set(edge.name!, graph.edge(edge).points.slice(1, -1));
  const nodes: PlacedNode[] = items.map(n => ({
    id: n.id,
    kind: 'icon',
    icon: '',
    width: 46,
    height: 46,
    label: n.name,
    labelPosition: 'below',
    position: { x: graph.node(n.id).x, y: graph.node(n.id).y }
  }));
  return { nodes, bends };
}

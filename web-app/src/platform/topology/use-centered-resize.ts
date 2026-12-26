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

import type { CanvasNode, Transform } from '@hertzbeat/service-map-canvas';
import { useLayoutEffect, useRef, type RefObject } from 'react';
import { fitServiceMap, nodeBounds, type MapEdge } from './service-map-layout';

type Geometry = {
  positioned: CanvasNode[];
  edges: MapEdge[];
  grouped: boolean;
  occluded: number;
  selected?: { kind: string; id: string } | undefined;
};
export function useCenteredResize(
  host: RefObject<HTMLDivElement>,
  view: Transform,
  restore: (view: Transform) => void,
  geometry: Geometry,
  revealedRef: React.MutableRefObject<string | undefined>
) {
  const latest = useRef({ view, restore, geometry });
  useLayoutEffect(() => {
    latest.current = { view, restore, geometry };
  });
  useLayoutEffect(() => {
    const frame = host.current;
    if (!frame || typeof ResizeObserver === 'undefined') return;
    let w = frame.clientWidth,
      h = frame.clientHeight;
    const observer = new ResizeObserver(() => {
      const { view, restore, geometry: g } = latest.current,
        nw = frame.clientWidth,
        nh = frame.clientHeight;
      if (!nw || !nh || (w === nw && h === nh)) return;
      const previous = fitServiceMap(g.positioned, Math.max(80, w - g.occluded), h, g.grouped);
      const wasFitted =
        Math.abs(previous.k - view.k) < 0.002 && Math.abs(previous.x - view.x) < 2 && Math.abs(previous.y - view.y) < 2;
      const next = wasFitted
        ? fitServiceMap(g.positioned, Math.max(80, nw - g.occluded), nh, g.grouped)
        : { x: view.x + (nw - w) / 2, y: view.y + (nh - h) / 2, k: view.k };
      restore(next);
      w = nw;
      h = nh;
    });
    observer.observe(frame);
    return () => observer.disconnect();
  }, [host]);
  useLayoutEffect(() => {
    const { positioned, edges, selected, occluded } = latest.current.geometry;
    const frame = host.current;
    const target = revealKey(selected, occluded);
    if (revealedRef.current === target) return;
    revealedRef.current = target;
    if (!frame || !selected) return;
    const edge = selected.kind === 'edge' ? edges.find(e => e.id === selected.id) : undefined;
    const nodes = positioned.filter(n => (edge ? n.id === edge.source || n.id === edge.target : n.id === selected.id));
    if (!nodes.length) return;
    const { view, restore } = latest.current;
    const bounds = nodeBounds(nodes, view.k),
      available = frame.clientWidth - occluded;
    const dx = revealAxis(bounds.minX * view.k + view.x, bounds.maxX * view.k + view.x, available);
    const dy = revealAxis(bounds.minY * view.k + view.y, bounds.maxY * view.k + view.y, frame.clientHeight);
    if (Math.abs(dx) > 1 || Math.abs(dy) > 1) restore({ ...view, x: view.x + dx, y: view.y + dy });
  }, [host, revealedRef, geometry.occluded, geometry.selected?.kind, geometry.selected?.id]);
}

export function revealKey(selected: Geometry['selected'], occluded: number) {
  return JSON.stringify([selected?.kind, selected?.id, occluded]);
}

function revealAxis(low: number, high: number, extent: number) {
  return high - low > extent - 16 ? (extent - low - high) / 2 : low < 8 ? 8 - low : Math.min(0, extent - 8 - high);
}

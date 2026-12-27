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

import type { Point } from '@hertzbeat/service-map-canvas';
import type { MapEdge, PlacedNode } from './service-map-layout';

export function mapCallShapes(edges: MapEdge[], nodes: Map<string, PlacedNode>, bends: Map<string, Point[]>) {
  return edges.flatMap(edge => {
    const source = nodes.get(edge.source);
    const target = nodes.get(edge.target);
    if (!source || !target) return [];
    return [{ edge, shape: callShape(source, target, bends.get(edge.id) ?? []), focused: Boolean(source.fanSide) }];
  });
}

function boundary(node: PlacedNode, toward: Point) {
  const { x, y } = node.position;
  const dx = toward.x - x,
    dy = toward.y - y;
  const radius = (node.width / 2 + 2) / Math.max(1, Math.hypot(dx, dy));
  return { x: x + dx * radius, y: y + dy * radius };
}

const controlFractions = [0.5, 0.35, 0.65, 0.2, 0.8, 0.1, 0.9];

function interpolate(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

export function callShape(source: PlacedNode, target: PlacedNode, bends: Point[]) {
  const start = boundary(source, bends[0] ?? target.position);
  const end = boundary(target, bends.at(-1) ?? source.position);
  if (source.fanSide && bends.length === 2)
    return fanCurve(start, bends[0]!, bends[1]!, end, source.fanSide === 'center');
  const points = [start, ...bends, end];
  const mid = (a: Point, b: Point) => interpolate(a, b, 0.5);

  let d = 'M' + coords(start);
  let segmentStart = start;
  const candidates: Point[][] = [];
  for (let i = 1; i < points.length - 1; i++) {
    const bend = points[i]!;
    const segmentEnd = mid(bend, points[i + 1]!);
    const from = segmentStart;
    candidates.push(
      controlFractions.map(t => interpolate(interpolate(from, bend, t), interpolate(bend, segmentEnd, t), t))
    );
    d += ' Q' + coords(bend) + ' ' + coords(segmentEnd);
    segmentStart = segmentEnd;
  }
  const bend = mid(points.at(-2)!, end);
  const dx = bend.x - end.x,
    dy = bend.y - end.y;
  const ratio = Math.min(1, 12 / Math.max(1, Math.hypot(dx, dy)));
  const tail = { x: end.x + dx * ratio, y: end.y + dy * ratio };
  d += ' L' + coords(tail);
  const label = bends[Math.floor((bends.length - 1) / 2)] ?? mid(start, end);
  candidates.push(controlFractions.map(t => interpolate(segmentStart, end, t)));
  const [preferred = []] = candidates.splice(Math.floor((candidates.length - 1) / 2), 1);
  return { d, tail, end, label, controlPoints: [...preferred, ...candidates.flat()] };
}

function fanCurve(start: Point, first: Point, second: Point, end: Point, outbound: boolean) {
  const ratio = Math.min(1, 9 / Math.max(1, Math.hypot(second.x - end.x, second.y - end.y)));
  const tail = { x: end.x + (second.x - end.x) * ratio, y: end.y + (second.y - end.y) * ratio };
  // The shared stem carries several calls. Label the curve closer to its individual peer.
  const at = (t: number) => {
    const left = interpolate(interpolate(start, first, t), interpolate(first, second, t), t);
    const right = interpolate(interpolate(first, second, t), interpolate(second, tail, t), t);
    return interpolate(left, right, t);
  };
  const label = at(outbound ? 0.74 : 0.26);
  return {
    d: 'M' + coords(start) + ' C' + coords(first) + ' ' + coords(second) + ' ' + coords(tail),
    tail,
    end,
    label,
    controlPoints: [label, ...controlFractions.map(t => at(outbound ? 0.45 + 0.5 * t : 0.05 + 0.5 * t))]
  };
}

function coords(p: Point) {
  return p.x + ',' + p.y;
}

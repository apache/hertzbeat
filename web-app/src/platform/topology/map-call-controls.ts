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

import type { Point } from '@hertzbeat/service-map-canvas';
import { nodeBounds, type PlacedNode } from './service-map-layout';

type Target = Point & { radius: number; origin?: Point; keyboardOnly?: true };
type NodeBounds = ReturnType<typeof nodeBounds>;
const directions = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [0.7, 0.7],
  [-0.7, 0.7],
  [0.7, -0.7],
  [-0.7, -0.7]
] as const;

export function placeCallControls(
  points: readonly Point[][],
  nodes: PlacedNode[],
  scale: number,
  visibleLabels: ReadonlySet<string>
): Target[] {
  const radius = 5 / scale;
  const labels = nodes.map(node => (visibleLabels.has(node.id) ? nodeBounds([node], scale) : nodeHitBox(node)));
  const taken: Target[] = [];
  return points.map(candidates => {
    const target = onCallPath(candidates, labels, taken, radius) ?? nearCallPath(candidates, labels, taken, radius);
    if (!target) return { ...candidates[0]!, radius: radius / 2, keyboardOnly: true };
    taken.push(target);
    return target;
  });
}

function nodeHitBox(node: PlacedNode) {
  const { x, y } = node.position;
  const radius = node.width / 2 + 5;
  return { minX: x - radius, maxX: x + radius, minY: y - radius, maxY: y + radius };
}

function onCallPath(points: Point[], labels: NodeBounds[], taken: Target[], radius: number) {
  for (const size of [radius, radius / 2]) {
    const point = points.find(candidate => controlFits(candidate, labels, taken, size));
    if (point) return { ...point, radius: size };
  }
}

function nearCallPath(points: Point[], labels: NodeBounds[], taken: Target[], radius: number) {
  const compact = radius / 2;
  for (const multiplier of [1.6, 3.2, 4.8, 6.4]) {
    const offset = radius * multiplier;
    for (const origin of points) {
      for (const [dx, dy] of directions) {
        const target = { x: origin.x + dx * offset, y: origin.y + dy * offset };
        if (controlFits(target, labels, taken, compact)) return { ...target, origin, radius: compact };
      }
    }
  }
}

function controlFits(point: Point, labels: NodeBounds[], taken: Target[], radius: number) {
  return (
    labels.every(box => point.x < box.minX || point.x > box.maxX || point.y < box.minY || point.y > box.maxY) &&
    taken.every(other => Math.hypot(point.x - other.x, point.y - other.y) > radius + other.radius)
  );
}

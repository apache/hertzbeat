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
import { labelWidth } from './service-map-layout';

type CallErrorLabel = { id: string; text: string; point: Point; errors: number; priority: number };
export const callErrorBaselineOffset = 6;

export function callErrorFontSize(scale: number) {
  return Math.max(11, 11 / scale);
}

export function visibleCallErrorLabels(labels: CallErrorLabel[], scale: number) {
  const size = callErrorFontSize(scale) * scale;
  const placed: { left: number; right: number; top: number; bottom: number }[] = [];
  const shown = new Map<string, string>();
  const ordered = [...labels].sort((a, b) => b.priority - a.priority || b.errors - a.errors);
  for (const { id, point, text } of ordered) {
    const x = point.x * scale;
    const baseline = point.y * scale - callErrorBaselineOffset;
    const half = (labelWidth(text) * size) / 26 + 4;
    const box = { left: x - half, right: x + half, top: baseline - size, bottom: baseline + size * 0.3 };
    if (
      placed.some(
        other => box.left < other.right && box.right > other.left && box.top < other.bottom && box.bottom > other.top
      )
    )
      continue;
    placed.push(box);
    shown.set(id, text);
  }
  return shown;
}

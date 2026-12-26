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

import { describe, expect, it, vi } from 'vitest';
import { placeCallControls } from './map-call-controls';
import { visibleCallErrorLabels } from './map-call-labels';

describe('map call pointer targets', () => {
  it('places overlapping calls on distinct available points along their paths', () => {
    const crossing = { x: 0, y: 0 };
    const onTheSecondCall = { x: 25, y: 10 };
    const placed = placeCallControls([[crossing], [crossing, onTheSecondCall]], [], 1, new Set());
    expect(placed).toEqual([
      { ...crossing, radius: 5 },
      { ...onTheSecondCall, radius: 5 }
    ]);
  });

  it('retains the real path point when dense calls need a displaced control', () => {
    const crossing = { x: 0, y: 0 };
    const [first, second] = placeCallControls([[crossing], [crossing]], [], 1, new Set());
    expect(second?.origin).toEqual(crossing);
    expect(Math.hypot(second!.x - first!.x, second!.y - first!.y)).toBeGreaterThan(first!.radius + second!.radius);
  });

  it('places a control beside an unlabeled node and keeps covered calls keyboard-accessible', () => {
    const node = {
      id: 'gateway',
      kind: 'icon' as const,
      position: { x: 0, y: 0 },
      width: 36,
      height: 36,
      label: 'very-long-gateway-service',
      labelPosition: 'below' as const,
      icon: ''
    };
    const open = { x: 30, y: 0 };
    expect(placeCallControls([[open]], [node], 1, new Set())).toEqual([{ ...open, radius: 5 }]);
    const dense = { ...node, width: 200, height: 200 };
    expect(placeCallControls([[node.position]], [dense], 1, new Set())).toEqual([
      { ...node.position, radius: 2.5, keyboardOnly: true }
    ]);
  });
});

describe('map error labels', () => {
  it('keeps the focused call text and another readable label when nearby captions intersect', () => {
    const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    try {
      const labels = [
        { id: 'large', text: '20 errors', point: { x: 0, y: 0 }, errors: 20, priority: 0 },
        { id: 'focused', text: '1 error', point: { x: 2, y: 1 }, errors: 1, priority: 2 },
        { id: 'clear', text: '3 errors', point: { x: 0, y: 200 }, errors: 3, priority: 0 }
      ];
      expect([...visibleCallErrorLabels(labels, 0.3).keys()]).toEqual(['focused', 'clear']);
      expect([
        ...visibleCallErrorLabels(
          labels.map(label => ({ ...label, priority: 0 })),
          0.3
        ).keys()
      ]).toEqual(['large', 'clear']);
    } finally {
      canvas.mockRestore();
    }
  });
});

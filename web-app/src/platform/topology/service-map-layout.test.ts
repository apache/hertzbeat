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

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { fitServiceMap, layoutServiceMap, nodeBounds, type MapNode } from './service-map-layout';

const node = (id: string): MapNode => ({ id, name: id, icon: '', status: 'unknown' });
const call = (source: string, target: string) => ({ id: source + '/' + target, source, target, name: '', status: '' });

describe('focused service map', () => {
  beforeAll(() => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  });
  afterAll(() => vi.restoreAllMocks());
  const services = ['payments', 'checkout', 'bank', 'risk', 'ledger', 'audit'];
  const edges = [
    call('checkout', 'payments'),
    call('payments', 'checkout'),
    ...services.slice(2).map(id => call('payments', id))
  ];

  it('fans out from a centered disc and gives reciprocal calls distinct paths', () => {
    const { nodes, bends } = layoutServiceMap(services.map(node), edges, 'payments');
    expect(nodes.every(n => n.width === n.height)).toBe(true);
    expect(nodes.find(n => n.id === 'payments')?.position).toEqual({ x: 0, y: 0 });
    expect(nodes.find(n => n.id === 'checkout')!.position.x).toBeLessThan(0);
    const downstream = nodes.filter(n => services.slice(2).includes(n.id));
    expect(new Set(downstream.map(n => n.position.x)).size).toBeGreaterThan(1);
    expect(bends.get('payments/checkout')).not.toEqual(bends.get('checkout/payments')?.slice().reverse());
    expect([...nodes].sort((a, b) => a.id.localeCompare(b.id))).toEqual(
      layoutServiceMap([...services].reverse().map(node), [...edges].reverse(), 'payments').nodes.sort((a, b) =>
        a.id.localeCompare(b.id)
      )
    );
  });

  it('includes the outward labels when fitting a narrow visible canvas', () => {
    const long = 'risk-acquirer-eu-west';
    const { nodes } = layoutServiceMap(
      [node('checkout'), node('payments'), node(long)],
      [call('checkout', 'payments'), call('payments', long)],
      'payments'
    );
    const view = fitServiceMap(nodes, 393, 500, false);
    const box = nodeBounds(nodes, view.k);
    expect(box.minX * view.k + view.x).toBeGreaterThanOrEqual(3);
    expect(box.maxX * view.k + view.x).toBeLessThanOrEqual(390);
  });
});

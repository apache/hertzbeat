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

import { describe, expect, it } from 'vitest';
import { overviewClusters } from './service-map-clusters';
import type { MapNode, MapEdge } from './service-map-layout';
import { resolveTopologyNodeIcon, serviceIcon } from './service-icon';

describe('service map overview', () => {
  const nodes: MapNode[] = Array.from({ length: 32 }, (_, i) => ({
    id: String(i),
    name: 'service-' + i,
    icon: '',
    status: 'unknown',
    owner: i < 16 ? 'shop' : 'billing'
  }));
  const edges: MapEdge[] = nodes.slice(1).map((n, i) => ({
    id: 'e' + i,
    name: n.name,
    source: String(i),
    target: n.id,
    status: i === 14 ? 'error' : 'unknown',
    errors: i === 14 ? 3 : 0
  }));
  it('retains faulty call endpoints, groups by actual ownership and restores original identities on expansion', () => {
    const folded = overviewClusters(nodes, edges, new Set(), undefined, 'Other', 'group');
    expect(folded.edges).toContain(edges[14]);
    expect(folded.nodes.length).toBeLessThan(12);
    expect(folded.nodes.reduce((n, node) => n + (node.members ?? 1), 0)).toBe(nodes.length);
    const all = overviewClusters(nodes, edges, new Set(folded.groups.keys()), undefined, 'Other', 'group');
    expect(all.edges).toEqual(edges);
    expect(all.nodes.map(n => n.id)).toEqual(nodes.map(n => n.id));
    const reveal = overviewClusters(nodes, edges, new Set(), { kind: 'edge', id: 'e30' }, 'Other', 'group');
    expect(reveal.edges).toContain(edges[30]);
  });
  it('uses explicit technology only and escapes service name initials', () => {
    expect(serviceIcon('payments', undefined, 'blue')).not.toEqual(serviceIcon('payments', 'postgresql', 'blue'));
    expect(decodeURIComponent(serviceIcon('postgres-unit', null, 'blue'))).toContain('>PU</text>');
    expect(decodeURIComponent(serviceIcon('<&', null, 'blue'))).toContain('&lt;&amp;');
  });

  it('uses the reported Nginx icon for an HTTP service whose name includes Redis', () => {
    const icon = serviceIcon('redis-proxy', 'nginx', 'blue');
    expect(resolveTopologyNodeIcon('nginx', 'blue').iconName).toBe('nginx-original');
    expect(icon).toBe(resolveTopologyNodeIcon('nginx', 'blue').iconSrc);
    expect(icon).not.toBe(serviceIcon('redis-proxy', 'redis', 'blue'));
  });
});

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

import { describe, expect, it } from 'vitest';
import { externalPresentation } from '../components/topology-canvas-test-fixtures';
import { serviceTrendParams } from '../api/service-call-trend';
import { dependencyCalls } from './dependency-trend';

const { nodes, edges } = externalPresentation().graph;
const entry = { ...nodes[0]!, namespace: 'shop', environment: 'staging' };
const peer = {
  ...nodes[1]!,
  entityName: 'orders',
  namespace: 'payments',
  environment: 'canary',
  entityType: 'service'
};
const edge = { ...edges[0]!, targetNodeId: peer.id, targetRef: null, relationSource: 'otlp-trace-call' };
const window = { from: 1772500860000, to: 1772500920000 };

describe('observed dependency scope', () => {
  it('uses the selected endpoints and their own deployment labels without mixing directions', () => {
    const rows = [{ edge, counterpart: peer, externalTarget: undefined }];
    const upstream = dependencyCalls({
      node: entry,
      rows,
      side: 'upstream',
      query: { window, depth: 1 },
      link: () => ''
    });
    const downstream = dependencyCalls({
      node: entry,
      rows,
      side: 'downstream',
      query: { window, depth: 1 },
      link: () => ''
    });
    expect(downstream[0]?.call).toEqual({
      source: { name: 'checkout', namespace: 'shop', environment: 'staging' },
      target: { name: 'orders', namespace: 'payments', environment: 'canary' }
    });
    expect(upstream[0]?.call.source).toEqual(downstream[0]?.call.target);
    expect(upstream[0]?.call.target).toEqual(downstream[0]?.call.source);
    expect(Object.fromEntries(serviceTrendParams(window, entry, peer))).toMatchObject({
      start: String(window.from),
      end: String(window.to),
      serviceName: 'checkout',
      serviceNamespace: 'shop',
      environment: 'staging',
      targetName: 'orders',
      targetNamespace: 'payments',
      targetEnvironment: 'canary'
    });
  });

  it('does not manufacture a trace series for catalog or unresolved relationships', () => {
    const rows = [
      { edge: { ...edge, relationSource: 'manual' }, counterpart: peer, externalTarget: undefined },
      { edge, counterpart: undefined, externalTarget: 'unknown' }
    ];
    expect(
      dependencyCalls({ node: entry, rows, side: 'downstream', query: { window, depth: 1 }, link: () => '' })
    ).toEqual([]);
  });
});

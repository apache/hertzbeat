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

import { expect, it } from 'vitest';
import { endpointFlowGraph, endpointFlowSchema } from './endpoint-flow';

function visit(service: string, parent: number, resource = service) {
  return {
    parent,
    at: {
      service,
      resource,
      namespace: null,
      environment: 'prod',
      evidence: 'parent-span',
      technology: null,
      spanId: 'a'.repeat(16),
      sampleTime: 1000
    }
  };
}
const traceId = 'b'.repeat(32);
const data = endpointFlowSchema.parse({
  requests: 2,
  sampled: 2,
  flows: [
    {
      traceId,
      center: 2,
      visits: [
        visit('public', -1),
        visit('router', 0, 'public route'),
        visit('api', 1),
        visit('stock', 2),
        visit('db', 3),
        visit('audit', 2)
      ]
    },
    {
      traceId,
      center: 2,
      visits: [visit('admin', -1), visit('router', 0, 'admin route'), visit('api', 1), visit('bank', 2)]
    }
  ]
});

it('filters actual invocations sharing a trace and keeps only the connecting path', () => {
  const original = endpointFlowGraph(data, {});
  const node = (name: string) => [...original.nodes.values()].find(n => n.at.service === name)!.id;
  const bounds = {
    start: { node: node('router'), service: 'router', resource: 'public route' },
    end: { node: node('db'), service: 'db' }
  };
  const focus = endpointFlowGraph(data, bounds);
  expect(focus.matched).toBe(1);
  expect([...focus.nodes.values()].map(n => n.at.service)).toEqual(['router', 'api', 'stock', 'db']);
  expect([...focus.edges.values()].map(e => e.requests)).toEqual([1, 1, 1]);
  expect(endpointFlowGraph(data, { ...bounds, end: { node: node('bank'), service: 'bank' } }).matched).toBe(0);
  expect(
    [...original.edges.values()].find(e => e.source === node('router') && e.target === node('api'))?.requests
  ).toBe(2);
});

it('rejects orphaned or cyclic visit indices at the API boundary', () => {
  const flow = data.flows[0]!;
  for (const parent of [-1, 0, 4, 20]) {
    expect(
      endpointFlowSchema.safeParse({
        ...data,
        flows: [{ ...flow, visits: [...flow.visits.slice(0, 3), visit('db', parent)] }]
      }).success
    ).toBe(false);
  }
});

it('shows the attribution that belongs to the selected peer sample', () => {
  const peer = (spanId: string, evidence: string, sampleTime: number) => {
    const entry = visit('store', 0, 'Read');
    return { ...entry, at: { ...entry.at, spanId, evidence, sampleTime, technology: 'postgresql' } };
  };
  const root = visit('api', -1);
  const old = peer('1'.repeat(16), 'server.address', 1000);
  const newer = peer('2'.repeat(16), 'db.namespace', 2000);
  const graph = endpointFlowGraph(
    {
      requests: 2,
      sampled: 2,
      flows: [
        { traceId, center: 0, visits: [root, old] },
        { traceId, center: 0, visits: [root, newer] }
      ]
    },
    {}
  );
  const resource = [...graph.nodes.values()].find(node => node.at.service === 'store')?.resources.get('Read');
  expect(resource).toMatchObject({ evidence: 'db.namespace', sample: { spanId: newer.at.spanId } });
});

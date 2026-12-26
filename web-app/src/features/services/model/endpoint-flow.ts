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

import { z } from 'zod';

const resource = z.object({
  service: z.string().min(1),
  namespace: z.string().nullable(),
  environment: z.string().nullable(),
  resource: z.string().nullable(),
  evidence: z.string().min(1),
  technology: z.string().nullable(),
  spanId: z.string().regex(/^[a-f0-9]{16}$/u),
  sampleTime: z.number().int().safe()
});
const invocation = z
  .object({
    traceId: z.string().regex(/^[a-f0-9]{32}$/u),
    center: z.number().int().nonnegative(),
    visits: z
      .array(z.object({ parent: z.number().int(), at: resource }))
      .min(1)
      .max(512)
  })
  .refine(
    ({ visits, center }) =>
      center < visits.length &&
      visits.every(({ parent }, i) => (i <= center ? parent === i - 1 : parent >= center && parent < i))
  );
export const endpointFlowSchema = z
  .object({
    requests: z.number().int().nonnegative().safe(),
    sampled: z.number().int().min(0).max(100),
    flows: z.array(invocation).max(100)
  })
  .refine(data => data.flows.length <= data.sampled && data.sampled <= data.requests);
export type EndpointFlow = z.infer<typeof endpointFlowSchema>;
type Resource = z.infer<typeof resource>;
const focus = z.object({ node: z.string(), service: z.string(), resource: z.string().nullable().optional() });
export const flowVisitSchema = z.object({
  identity: z.string(),
  expanded: z.boolean(),
  bounds: z.object({ start: focus.optional(), end: focus.optional() }),
  target: z.object({ kind: z.enum(['node', 'edge']), id: z.string() }).nullable(),
  resource: z.string().nullable().optional()
});
export type FlowFocus = z.infer<typeof focus>;
export type EndpointFlowPosition = Omit<z.infer<typeof flowVisitSchema>, 'identity'>;
export type FlowBounds = EndpointFlowPosition['bounds'];
export type EndpointFlowVisit = {
  position: EndpointFlowPosition;
  change: (patch: Partial<EndpointFlowPosition>) => void;
  openTrace: (path: string) => void;
};
export type FlowSample = Pick<Resource, 'sampleTime' | 'spanId'> & { traceId: string };
export type FlowResource = {
  name: string | null;
  evidence: string;
  upstream: boolean;
  downstream: boolean;
  sample: FlowSample;
};
export type FlowNode = { id: string; at: Resource; resources: Map<string | null, FlowResource> };
type FlowEdge = { id: string; source: string; target: string; requests: number; sample: FlowSample };

function serviceId(at: Resource) {
  return JSON.stringify([
    at.service,
    at.namespace,
    at.environment,
    at.evidence === 'parent-span' ? null : at.technology
  ]);
}

function matches(at: Resource, focus: FlowFocus) {
  return serviceId(at) === focus.node && (focus.resource === undefined || focus.resource === at.resource);
}

// Only join an upstream and downstream selection when this individual server invocation contains both.
function visibleVisits(flow: z.infer<typeof invocation>, { start, end }: FlowBounds) {
  const { center, visits } = flow;
  const first = start ? visits.findIndex((visit, i) => i < center && matches(visit.at, start)) : 0;
  if (first < 0) return [];
  if (!end) return visits.map((_, i) => i).slice(first);
  const kept = new Set<number>();
  for (let i = center + 1; i < visits.length; i++) {
    if (!matches(visits[i]!.at, end)) continue;
    for (let n = i; n >= first && !kept.has(n); n = visits[n]!.parent) kept.add(n);
  }
  return [...kept].sort((a, b) => a - b);
}

function recordNode(nodes: Map<string, FlowNode>, at: Resource, sample: FlowSample, position: number) {
  const id = serviceId(at);
  const node = nodes.get(id) ?? { id, at, resources: new Map<string | null, FlowResource>() };
  const option = node.resources.get(at.resource) ?? {
    name: at.resource,
    evidence: at.evidence,
    upstream: false,
    downstream: false,
    sample
  };
  if (position < 0) option.upstream = true;
  if (position > 0) option.downstream = true;
  if (sample.sampleTime > option.sample.sampleTime) {
    option.sample = sample;
    option.evidence = at.evidence;
  }
  node.resources.set(at.resource, option);
  nodes.set(id, node);
  return id;
}

export function endpointFlowGraph(data: EndpointFlow, bounds: FlowBounds) {
  const nodes = new Map<string, FlowNode>();
  const edges = new Map<string, FlowEdge>();
  let matched = 0;
  for (const flow of data.flows) {
    const shown = visibleVisits(flow, bounds);
    if (!shown.length) continue;
    matched++;
    const seen = new Set<string>();
    for (const i of shown) {
      const { parent, at } = flow.visits[i]!;
      const sample = { traceId: flow.traceId, spanId: at.spanId, sampleTime: at.sampleTime };
      const target = recordNode(nodes, at, sample, i - flow.center);
      if (i === shown[0]) continue;
      const source = serviceId(flow.visits[parent]!.at);
      const id = JSON.stringify([source, target]);
      if (seen.has(id)) continue;
      seen.add(id);
      const edge = edges.get(id) ?? { id, source, target, requests: 0, sample };
      edge.requests++;
      edges.set(id, edge);
    }
  }
  return { matched, nodes, edges };
}
export type EndpointFlowGraph = ReturnType<typeof endpointFlowGraph>;

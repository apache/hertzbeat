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
import type { Page } from '@playwright/test';
import { button, capture, evidence, exchange, expect, responseData, test } from './browser';
import { python } from './managed';
import { query } from './readback';
import { waitForTopologyPanel } from './topology-controls';
import type { Scope } from './wizard';

type Call = { traceId: string; spanId: string; caller: string; orderId: string; httpStatus: number };
export type Calls = {
  start: number;
  end: number;
  primary: string;
  namespace: string;
  checkout: string;
  go: number;
  records: Call[];
};
type Graph = {
  nodes: { id: string; entityName: string; namespace: string; environment: string }[];
  partial: boolean;
  edges: {
    sampleSpanId: string;
    sourceNodeId: string;
    targetNodeId: string;
    sampleTraceId: string;
    relationSource: string;
  }[];
  edgePage: { pageSize: number; pageIndex: number; totalElements: number; hasNext: boolean };
};

export async function recordCalls(service: Scope) {
  return test.step('Send 26 distinct caller traces through the live child and compare the server spans in GreptimeDB', async () => {
    const calls = await python<Calls>('orders', { ...service, topology: true });
    expect(calls).toMatchObject({
      primary: 'pages-' + service.name,
      namespace: service.namespace,
      checkout: service.name
    });
    expect(calls.records).toHaveLength(26);
    const input = { ...service, environment: calls.primary };
    const read = () => query(input, { start: calls.start, end: calls.end }, { signal: 'traces' });
    await expect.poll(async () => (await read()).rows.length, { timeout: 45000 }).toBe(26);
    const result = await read();
    const first = calls.records[0];
    const server = result.rows.find(row => row.trace_id === first.traceId)!;
    expect(server.parent_span_id).toMatch(/^[0-9a-f]{16}$/);
    const caller = { ...input, name: first.caller, serviceInstanceId: first.caller + '-' + calls.primary };
    const before = { start: calls.start - 30000, end: calls.start - 1 };
    const readParent = () => query(caller, before, { signal: 'traces' });
    const expected = { trace_id: first.traceId, span_id: server.parent_span_id, span_name: 'POST /checkout' };
    await expect
      .poll(async () => (await readParent()).rows, { timeout: 45000 })
      .toContainEqual(expect.objectContaining(expected));
    const outside = await readParent();
    evidence(service.name + '-callers', { calls, input, outside, ...result });
    expect(result.rows).toHaveLength(26);
    expect(new Set(calls.records.map(row => row.traceId)).size).toBe(26);
    expect(new Set(calls.records.map(row => row.caller)).size).toBe(26);
    for (const order of calls.records) {
      expect(order.httpStatus).toBe(200);
      expect(result.rows.find(r => r.trace_id === order.traceId)).toMatchObject({
        service_name: input.name,
        span_id: order.spanId,
        span_name: 'POST /checkout'
      });
    }
    return calls;
  });
}

export async function inspectPages(page: Page, calls: Calls) {
  await test.step('Read disjoint relationship pages, open the combined view and compare all trace IDs after reload', async () => {
    const tag = calls.checkout;
    await page.setViewportSize({ width: 390, height: 844 });
    const params = {
      start: String(calls.start),
      end: String(calls.end),
      environment: calls.primary,
      sourceKind: 'all',
      depth: '1'
    };
    const first = new URLSearchParams({ ...params, pageIndex: '0', pageSize: '25' });
    const previous = button(page, 'Previous edge page');
    const next = button(page, 'Next edge page');
    const size = page.getByRole('combobox', { name: 'Edges per page', exact: true });
    const table = page.getByRole('row').filter({ has: page.getByRole('cell', { name: 'Edge', exact: true }) });
    const read = async (phase: string, index: number, n: number, action: () => Promise<unknown>) => {
      const response = await exchange(page, 'GET', '/api/topology', action);
      const graph = await responseData<Graph>(response);
      const request = Object.fromEntries(new URL(response.url()).searchParams);
      const url = Object.fromEntries(new URL(page.url()).searchParams);
      const target = { ...params, pageIndex: String(index), pageSize: String(n) };
      evidence(tag + '-edges-' + phase, { request, url, graph });
      expect(request).toMatchObject(target);
      expect(url).toMatchObject(target);
      expect(graph.edgePage).toEqual({
        pageIndex: index,
        pageSize: n,
        totalElements: 26,
        hasNext: n === 25 && index === 0
      });
      const nodes = new Map(graph.nodes.map(node => [node.id, node]));
      const count = Math.min(n, 26 - index * n);
      expect(graph.edges).toHaveLength(count);
      expect(graph.partial).toBe(n === 25);
      for (const edge of graph.edges) {
        expect(edge.relationSource).toBe('otlp-trace-call');
        const call = calls.records.find(c => c.traceId === edge.sampleTraceId);
        expect(call).toBeDefined();
        expect(edge.sampleSpanId).toBe(call!.spanId);
        const scope = { namespace: calls.namespace, environment: calls.primary };
        expect(nodes.get(edge.sourceNodeId)).toMatchObject({ ...scope, entityName: call!.caller });
        expect(nodes.get(edge.targetNodeId)).toMatchObject({ ...scope, entityName: tag });
      }
      const toggle = button(page, 'Toggle evidence');
      await expect(toggle).toBeVisible();
      if ((await toggle.getAttribute('aria-expanded')) === 'false') await toggle.click();
      await expect(table).toHaveCount(count);
      await expect(table.filter({ hasText: tag })).toHaveCount(count);
      const current = page.getByText('Edge page ' + (index + 1), { exact: true });
      const total = page.getByText('26 matching edges', { exact: true });
      await waitForTopologyPanel(toggle);
      for (const control of [size, current, total, previous, next]) {
        await expect(control).toBeVisible();
        await control.scrollIntoViewIfNeeded();
        await expect(control).toBeInViewport({ ratio: 0.99 });
        const box = await control.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.height).toBeLessThan(40);
      }
      evidence(tag + '-viewport-' + phase, {
        viewport: page.viewportSize(),
        previous: await previous.boundingBox(),
        next: await next.boundingBox(),
        current: await current.boundingBox(),
        total: await total.boundingBox(),
        size: await size.boundingBox()
      });
      await capture(page, tag + '-edges-' + phase);
      return graph.edges.map(x => x.sampleTraceId).sort();
    };
    const head = await read('first', 0, 25, () => page.goto('/topology?' + first.toString()));
    await expect(previous).toBeDisabled();
    const tail = await read('last', 1, 25, () => next.click());
    await expect(next).toBeDisabled();
    await expect(previous).toBeEnabled();
    const ids = calls.records.map(c => c.traceId).sort();
    expect(head.concat(tail).sort()).toEqual(ids);
    await size.press('Enter');
    await expect(size).toHaveAttribute('aria-expanded', 'true');
    await size.press('ArrowDown');
    expect(await read('larger', 0, 50, () => size.press('Enter'))).toEqual(ids);
    await expect(previous).toBeDisabled();
    await expect(next).toBeDisabled();
    expect(await read('reload', 0, 50, () => page.reload())).toEqual(ids);
  });
}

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

import { capture, evidence, expect } from './browser';
import { python } from './managed';
import { signals, type Session, type Signal, type Scope } from './wizard';
import { type Sample } from './readback';

type Batch = {
  resources: Record<string, string>;
  metric: string;
  value: number;
  log: string;
  span: string;
  traceId: string;
  spanId: string;
  time: number;
  endpoint: string;
  sent: { signal: Signal }[];
};
type Control = keyof Scope | 'time' | 'none';

async function visibleResources(s: Session) {
  const scope = s.page.locator('[data-upstream-scope]');
  await expect(scope).toBeVisible();
  const rows = scope.locator('code');
  await expect(rows).toHaveCount(4);
  const resources = Object.fromEntries(
    (await rows.allInnerTexts()).map(row => {
      const separator = row.indexOf('=');
      expect(separator).toBeGreaterThan(0);
      return [row.slice(0, separator), row.slice(separator + 1)];
    })
  );
  expect(resources).toEqual({
    'service.name': s.service.name,
    'service.namespace': s.service.namespace,
    'deployment.environment.name': s.service.environment,
    'service.instance.id': s.service.serviceInstanceId
  });
  return resources;
}

export async function send(
  s: Session,
  wire: 'grpc' | 'http',
  id: string,
  kinds: Signal[] = signals,
  wrong: Control = 'none'
) {
  const mark = s.tag.replaceAll('-', '_') + '_' + id;
  const external = s.recipe === 'opentelemetry_collector';
  const upstream = external ? await visibleResources(s) : undefined;
  if (upstream) {
    await s.page.locator('[data-upstream-scope]').scrollIntoViewIfNeeded();
    await capture(s.page, s.tag + '-upstream-' + id, [s.page.locator('pre,input,textarea')]);
  }
  const v = await python<Batch>('sender', {
    wire,
    tag: s.tag,
    mark,
    kinds,
    wrong,
    service: s.service,
    external,
    upstream
  });
  if (upstream) expect(v.resources).toEqual(upstream);
  expect(v.endpoint).toBe('127.0.0.1:' + (wire === 'grpc' ? '4317' : '4318'));
  expect(v.sent.map(x => x.signal).sort()).toEqual([...kinds].sort());
  expect(v.traceId).toMatch(/^[0-9a-f]{32}$/);
  evidence(s.tag + '-send-' + id, upstream ? { ...v, displayedResources: upstream } : v);
  const samples: Sample[] = [
    { signal: 'metrics', metric: v.metric, value: v.value },
    { signal: 'logs', marker: v.log, traceId: v.traceId },
    { signal: 'traces', marker: v.span, traceId: v.traceId }
  ];
  const identity = { ...s.service };
  if (wrong !== 'none' && wrong !== 'time') identity[wrong] += '-other';
  return { v, samples: samples.filter(sample => kinds.includes(sample.signal)), identity };
}

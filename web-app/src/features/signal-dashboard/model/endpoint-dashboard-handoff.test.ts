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
import { buildServicesPath } from '@/shared/navigation/services-path';
import { readDashboardPanelHandoff } from './signal-dashboard-handoff';

const query = {
  observed: true,
  serviceName: 'payments',
  serviceNamespace: 'shop',
  environment: 'prod',
  timeZone: 'Asia/Shanghai',
  start: 1000,
  end: 2000,
  endpointSelection: { traceId: 'a'.repeat(32), spanId: 'b'.repeat(16), errorsOnly: false, page: 0 }
};
const source = {
  version: 1,
  returnTo: buildServicesPath(query),
  timeWindow: { from: 1000, to: 2000 },
  endpointChart: {
    title: 'Charge time',
    resource: 'POST /charge',
    view: { kind: 'request-time', mode: 'share', group: 'resource' }
  }
};

describe('endpoint dashboard handoff', () => {
  it('persists the canonical identity and current graph independently of the example and source window', () => {
    const result = readDashboardPanelHandoff(source);
    expect(result?.returnTo).toBe(source.returnTo);
    expect(result?.timeWindow).toEqual(source.timeWindow);
    expect(result?.document.spec.timezone).toBe(query.timeZone);
    expect(result?.document.spec.panels.endpoint?.spec).toEqual({
      display: { name: 'Charge time' },
      queries: [],
      plugin: {
        kind: 'HertzBeatEndpointChart',
        spec: {
          version: 1,
          serviceName: 'payments',
          serviceNamespace: 'shop',
          environment: 'prod',
          resource: 'POST /charge',
          view: { kind: 'request-time', mode: 'share', group: 'resource' }
        }
      }
    });
  });

  it('supports a named or unnamed latency distribution and rejects a changed source or incompatible graph', () => {
    for (const resource of ['', "GET /user's/{id}"]) {
      const graph = { ...source.endpointChart, resource, view: { kind: 'latency' } };
      expect(
        readDashboardPanelHandoff({ ...source, endpointChart: graph })?.document.spec.panels.endpoint?.spec.plugin.spec
      ).toMatchObject({ resource, view: graph.view });
    }
    const invalid = [
      { returnTo: buildServicesPath({ ...query, endpointSelection: undefined }) },
      { timeWindow: { from: 1000, to: 2001 } },
      { document: {} },
      { serviceMapTitle: 'Map' },
      { endpointChart: { ...source.endpointChart, view: { kind: 'latency', group: 'resource' } } }
    ];
    for (const change of invalid) expect(readDashboardPanelHandoff({ ...source, ...change })).toBeUndefined();
  });
});

it('rejects mixed entry points, invalid service fields and untrusted return targets', () => {
  const document = readDashboardPanelHandoff(source)?.document;
  expect(document).toBeDefined();
  expect(readDashboardPanelHandoff({ ...source, document })).toBeUndefined();
  expect(
    readDashboardPanelHandoff({ ...source, endpointChart: { ...source.endpointChart, resource: 'POST /orders\n' } })
  ).toBeUndefined();
  expect(
    readDashboardPanelHandoff({ ...source, returnTo: 'https://example.invalid' + source.returnTo })
  ).toBeUndefined();
  expect(
    readDashboardPanelHandoff({ ...source, returnTo: buildServicesPath({ ...query, endpointSelection: undefined }) })
  ).toBeUndefined();
});

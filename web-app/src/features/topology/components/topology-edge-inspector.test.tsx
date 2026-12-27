/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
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

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';

import type { TopologyRedMetrics } from '../model/topology-contract';
import { externalPresentation } from './topology-canvas-test-fixtures';
import { EdgeInspector } from './topology-edge-inspector';
import type { EdgeInspectorSelection } from './topology-inspector-elements';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);

function Location() {
  const location = useLocation();
  return <output>{location.pathname + location.search}</output>;
}
const traceId = 'a'.repeat(32);
const spanId = '1'.repeat(16);
const window = { from: 1750000000000, to: 1750000060000 };
function renderCall(
  relationSource: string,
  badges: string[],
  sampleTime?: number,
  metrics?: Partial<TopologyRedMetrics>
) {
  const { nodes, edges } = externalPresentation().graph;
  const selected: EdgeInspectorSelection = {
    kind: 'edge',
    source: nodes[0],
    target: undefined,
    externalTarget: 'payments.example',
    edge: {
      ...edges[0]!,
      redMetrics: { ...edges[0]!.redMetrics, ...metrics },
      relationSource,
      evidenceBadges: badges,
      sampleTraceId: traceId,
      sampleSpanId: spanId,
      sampleTime
    }
  };
  render(
    <MemoryRouter initialEntries={['/topology?sourceKind=otlp-trace-call&depth=1&timeZone=Asia%2FSeoul']}>
      <EdgeInspector selected={selected} actions={{ openEntity: vi.fn(), querySignals: vi.fn() }} window={window} />
      <Location />
    </MemoryRouter>
  );
}
it.each(['otlp-trace-call', 'manual-retarget'])(
  'shows the originating span for %s and preserves the exact edge on return',
  relationSource => {
    const badges = relationSource === 'otlp-trace-call' ? ['otlp-trace-call'] : ['otlp-trace-call', relationSource];
    renderCall(relationSource, [...badges, traceId, 'POST /charge'], window.from - 50);
    expect(screen.getByText('POST /charge')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'topology.detail.openSample' }));
    const target = new URL(screen.getByRole('status').textContent, 'https://example.test');
    expect(target.pathname).toBe('/explore');
    expect(Object.fromEntries(target.searchParams)).toMatchObject({
      traceId,
      spanId,
      start: String(window.from - 50),
      timeZone: 'Asia/Seoul'
    });
    const origin = new URL(target.searchParams.get('returnTo')!, 'https://example.test');
    expect(origin.pathname).toBe('/topology');
    expect(Object.fromEntries(origin.searchParams)).toMatchObject({
      start: String(window.from),
      end: String(window.to),
      edgeId: 'edge-external',
      timeZone: 'Asia/Seoul'
    });
  }
);

it('keeps a measured zero beside unavailable metrics in the selected call', () => {
  renderCall('otlp-trace-call', ['otlp-trace-call'], window.from, { errorCount: 0 });
  expect(screen.getByText('topology.metrics.errorCount').nextElementSibling).toHaveTextContent(/^0$/);
  expect(screen.getAllByLabelText('topology.metrics.unavailable')).toHaveLength(5);
});

it('does not use an unrelated evidence badge as a span or invent a sample time', () => {
  renderCall('manual-dependency', ['manual-dependency', traceId, 'not a span']);
  expect(screen.queryByText('not a span')).toBeNull();
  expect(screen.queryByRole('button', { name: 'topology.detail.openSample' })).toBeNull();
});

it('distinguishes an inferred peer from an operation with the same name', () => {
  renderCall('otlp-trace-call', ['otlp-trace-call', traceId, 'inferred-peer'], window.from);
  expect(screen.getByText('topology.detail.observedCall')).toBeVisible();
  expect(screen.getByText('inferred-peer')).toBeVisible();
});
it('shows the original operation of a peer without relabelling its source', () => {
  renderCall('otlp-trace-call', ['otlp-trace-call', 'inferred-peer', 'db.name', traceId, 'SELECT cart'], window.from);
  expect(screen.getByText('topology.detail.inferredCall')).toBeVisible();
  expect(screen.getByText('SELECT cart')).toBeVisible();
});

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
import { afterEach, expect, it, vi } from 'vitest';
import { externalPresentation } from '../components/topology-canvas-test-fixtures';
import type { NodeInspectorSelection } from '../components/topology-inspector-elements';
import type { TopologyQuery } from '../model/topology-model';
import type { ServiceContext } from '../model/service-context';
import { callEvidenceFor } from './observed-call-evidence';

const { context, trends } = vi.hoisted(() => ({ context: vi.fn(), trends: vi.fn() }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } }) }));
vi.mock('../controller/use-service-context', () => ({ useServiceContext: context }));
vi.mock('../controller/use-service-version-comparison', () => ({ useServiceVersionComparison: () => ({}) }));
vi.mock('../controller/use-dependency-trends', () => ({ useDependencyTrends: trends }));
vi.mock('./service-map-trend-panel', () => ({ ServiceMapTrendPanel: () => <p>service trend</p> }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const query: TopologyQuery = {
  depth: 1,
  sourceKind: 'otlp-trace-call',
  window: { from: 1000, to: 5000 },
  timeZone: 'UTC'
};
const renderEvidence = callEvidenceFor(vi.fn());

function selection(peer?: string): NodeInspectorSelection {
  const { nodes, edges } = externalPresentation().graph;
  const node = {
    ...nodes[1]!,
    id: 'target',
    entityId: null,
    entityName: 'orders',
    entityType: peer ?? 'service',
    evidenceBadges: peer ? ['otlp-trace-call', 'inferred-peer', 'peer.service'] : ['otlp-trace-call']
  };
  const edge = { ...edges[0]!, targetNodeId: node.id, relationSource: 'otlp-trace-call' };
  return {
    kind: 'node',
    node,
    partial: false,
    upstream: [{ edge, counterpart: nodes[0], externalTarget: undefined }],
    downstream: []
  };
}

it.each(['remote-service', 'service'])(
  'keeps dependency evidence without querying a service profile for an inferred %s',
  type => {
    context.mockReturnValue({ failure: 'permission' });
    trends.mockReturnValue({ failure: 'permission' });
    render(renderEvidence(selection(type), query));
    expect(screen.getByRole('link', { name: 'checkout' })).toHaveAttribute(
      'href',
      expect.stringContaining('edgeId=edge-external')
    );
    expect(screen.getByRole('status')).toHaveTextContent('topology.evidence.permission');
    expect(screen.queryByText('serviceMap.noSamples')).toBeNull();
    expect(screen.queryByText('serviceMap.openDeployment')).toBeNull();
    expect(screen.queryByText('service trend')).toBeNull();
    expect(context).not.toHaveBeenCalled();
  }
);

it('keeps failures before dependencies and resets the open state only when the evidence changes', () => {
  const data: ServiceContext = {
    settings: { revision: 1, targetBasisPoints: null, windowDays: null, componentId: null },
    componentName: null,
    deployments: [],
    monitoring: null,
    versions: [],
    failures: [],
    incidents: [],
    objectiveRequests: null
  };
  context.mockReturnValue({ data });
  trends.mockReturnValue({ series: new Map([['edge-external', []]]) });
  const selected = selection();
  const { rerender } = render(renderEvidence(selected, query));
  const details = () => screen.getByText('serviceMap.context.failedOps').closest('details')!;
  const table = screen.getByRole('table');
  const info = screen.getByRole('region', { name: 'serviceMap.context.title' });
  expect(details().compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(table.compareDocumentPosition(info) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getAllByLabelText('serviceMap.noSamples')).toHaveLength(2);
  fireEvent.click(screen.getByText('serviceMap.context.failedOps'));
  fireEvent(details(), new Event('toggle'));
  expect(details().open).toBe(true);
  rerender(renderEvidence(selected, { ...query, window: { from: 1000, to: 5000 } }));
  expect(details().open).toBe(true);
  rerender(renderEvidence(selected, { ...query, window: { from: 2000, to: 6000 } }));
  expect(details().open).toBe(false);
});

it('leaves ordinary entity relations and windows without a range to the inspector', () => {
  expect(renderEvidence(selection(), { depth: 1 })).toBeNull();
  expect(renderEvidence(selection(), { ...query, sourceKind: 'entity-relation' })).toBeNull();
});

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

import { cleanup, render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { i18n, initializeI18n, loadLocale } from '@/core/i18n/i18n';
import type { TopologyGraph } from '../model/topology-contract';
import { buildTopologyPresentation } from '../model/topology-view-model';
import { TopologyCanvasLegend } from './topology-canvas-legend';

describe('topology canvas legend', () => {
  beforeAll(async () => {
    await initializeI18n();
    await loadLocale('en-US');
  });
  afterEach(cleanup);

  it('shows every runtime health state represented by the nodes', () => {
    render(
      <I18nextProvider i18n={i18n}>
        <TopologyCanvasLegend
          presentation={buildTopologyPresentation(graph(['healthy', 'degraded', 'critical', 'paused', 'unknown']))}
        />
      </I18nextProvider>
    );

    for (const state of ['healthy', 'degraded', 'critical', 'paused', 'unknown']) {
      expect(screen.getByText(i18n.t(`serviceMap.healthValues.${state}`))).toBeInTheDocument();
    }
  });

  it('keeps historical monitor warning distinct from entity degraded', () => {
    render(
      <I18nextProvider i18n={i18n}>
        <TopologyCanvasLegend presentation={buildTopologyPresentation(graph(['warning', 'degraded']))} />
      </I18nextProvider>
    );

    expect(screen.getByText(i18n.t('topology.legend.warning'))).toBeInTheDocument();
    expect(screen.getByText(i18n.t('serviceMap.healthValues.degraded'))).toBeInTheDocument();
  });
});

function graph(health: string[]): TopologyGraph {
  const metrics = {
    requestRatePerSecond: null,
    requestCount: null,
    errorRate: null,
    errorCount: null,
    latencyP95Ms: null,
    latencyAvgMs: null
  };
  return {
    apiBacked: true,
    focusEntityId: null,
    depth: 1,
    partial: false,
    partialReasons: [],
    edgePage: { pageIndex: 0, pageSize: 25, totalElements: 0, hasNext: false },
    sourceKinds: [],
    nodes: health.map((state, index) => ({
      id: 'node-' + index,
      entityId: index + 1,
      entityName: 'node-' + index,
      entityType: state === 'warning' ? 'monitor' : 'service',
      namespace: '',
      environment: '',
      health: state,
      focus: false,
      evidenceBadges: [],
      redMetrics: metrics
    })),
    edges: [],
    impactTimeline: []
  };
}

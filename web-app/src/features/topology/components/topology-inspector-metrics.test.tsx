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
import { afterEach, expect, it, vi } from 'vitest';

import { TopologyInspectorMetrics } from './topology-inspector-metrics';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);

const metrics = {
  requestRatePerSecond: 1.5,
  errorRate: 0,
  latencyP95Ms: 12,
  requestCount: 5,
  errorCount: 0,
  latencyAvgMs: 7
};

it('shows measured counts next to the rates without treating zero errors as missing', () => {
  render(<TopologyInspectorMetrics metrics={metrics} />);
  expect(screen.getAllByRole('term').map(n => n.textContent)).toEqual(
    ['requestRate', 'errorRate', 'latencyP95', 'requestCount', 'errorCount', 'latencyAvg'].map(
      label => 'topology.metrics.' + label
    )
  );
  expect(screen.getAllByRole('definition').map(n => n.textContent)).toEqual([
    '1.50',
    '0.00%',
    '12.0 ms',
    '5',
    '0',
    '7.0 ms'
  ]);
});

it('leaves unknown counts unavailable when the node has no single deployment', () => {
  render(
    <TopologyInspectorMetrics metrics={{ ...metrics, requestCount: null, errorCount: null, latencyAvgMs: null }} />
  );
  expect(screen.getAllByLabelText('topology.metrics.unavailable')).toHaveLength(3);
});

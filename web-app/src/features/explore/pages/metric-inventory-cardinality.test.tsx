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

import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useMetricCardinality } from '../controller/use-metric-cardinality';
import { MetricInventoryInspection } from './metric-inventory-inspection';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../controller/use-metric-label-suggestions', () => ({
  useMetricLabelSuggestions: () => ({ state: 'ready', items: [], truncated: false })
}));
vi.mock('../controller/use-metric-cardinality', () => ({ useMetricCardinality: vi.fn() }));

it('reads the inspected metric with the active operation and tag filter only when opened', () => {
  vi.mocked(useMetricCardinality).mockReturnValue({ message: 'common.loading' });
  const query = {
    signal: 'metrics' as const,
    timeRange: 'last-30m' as const,
    query: 'earlier',
    serviceName: 'checkout',
    serviceNamespace: 'shop',
    environment: 'test',
    operationName: 'charge',
    metricFilter: 'pod=worker-002'
  };
  const window = { from: 100, to: 300 };
  render(
    <MetricInventoryInspection
      item={{ metricName: 'workers', family: null }}
      query={query}
      window={window}
      close={vi.fn()}
      select={vi.fn()}
    />
  );
  expect(useMetricCardinality).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'explore.metricCardinality.title' }));
  expect(useMetricCardinality).toHaveBeenCalledWith({ ...query, query: 'workers' }, window);
});

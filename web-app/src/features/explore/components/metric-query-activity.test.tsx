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
import { parseMetricInventory } from '../api/explore-metric-schema';
import { inventoryValue } from '../model/metric-inventory-columns';
import { MetricQueryActivity } from './metric-query-activity';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: { time?: string; days?: string }) => values?.time ?? values?.days ?? key
  })
}));

it('changes the activity horizon independently of the sample window and shows the earliest retained activity', () => {
  const change = vi.fn();
  const view = render(<MetricQueryActivity value="all" since={null} change={change} />);
  expect(screen.getByText('explore.metricInventory.noHistory')).toBeVisible();
  fireEvent.change(screen.getByRole('combobox'), { target: { value: '60' } });
  expect(change).toHaveBeenCalledWith('60');
  view.rerender(<MetricQueryActivity value="60" since={1700000000000} change={change} />);
  expect(screen.getByText('2023-11-14T22:13:20.000Z')).toBeVisible();
});

it('preserves distinct receipt and read times, including missing historical evidence', () => {
  const raw = {
    source: 'greptime-inventory',
    context: null,
    limit: 1,
    truncated: false,
    activitySince: 5500,
    items: [
      {
        metricName: 'duration',
        family: null,
        lastSampleAt: 10,
        activity: { lastReceivedAt: 5500, lastQueriedAt: null }
      }
    ]
  };
  const item = parseMetricInventory(raw).items[0]!;
  expect(inventoryValue(item, 'lastReceivedAt')).toBe('1970-01-01T00:00:05.500Z');
  expect(inventoryValue(item, 'lastQueriedAt')).toBeNull();
  expect(() => parseMetricInventory({ ...raw, activitySince: -1 })).toThrow();
});

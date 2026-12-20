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

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { parseMetricInventory } from '../api/explore-metric-schema';
import { MetricInventoryDetails } from './metric-inventory-details';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);

it('keeps a failed metadata read distinct from a successful read with no declared unit', () => {
  const keys = { state: 'unavailable' as const, items: [], truncated: false };
  render(
    <MetricInventoryDetails
      item={{ metricName: 'old', family: null, lastSampleAt: 0 }}
      keys={keys}
      values={keys}
      tag={undefined}
      setTag={vi.fn()}
      close={vi.fn()}
      select={vi.fn()}
    />
  );
  expect(screen.getByText('explore.metricComposition.metadataUnavailable')).toBeVisible();
  expect(screen.getByText('explore.metricInventory.fields.declaredUnit').nextElementSibling).toHaveTextContent(
    'explore.metricInventory.unknown'
  );
  expect(screen.queryByText('explore.metricInventory.undeclared')).toBeNull();
  expect(screen.getByText('1970-01-01T00:00:00.000Z')).toBeVisible();
  expect(screen.getByText('explore.metricInventory.tagsUnavailable')).toBeVisible();
});

it('discloses scoped submission separately from the native declaration and uses the query identifier', () => {
  const keys = { state: 'ready' as const, items: [], truncated: false };
  const item = parseMetricInventory({
    source: 'greptime-inventory',
    context: null,
    limit: 1,
    truncated: false,
    items: [
      {
        metricName: 'jobs_events',
        family: null,
        metadata: {
          state: 'available',
          source: 'opentelemetry',
          quality: 'declared',
          originalName: 'jobs.events',
          declaredType: 'updown_counter',
          declaredUnit: null,
          temporality: 'delta',
          description: null,
          sampleRole: 'unknown',
          sampleUnit: null
        },
        typeInfo: { submissionType: 'rate', basis: 'reported', temporality: 'delta', queryValueType: 'number' }
      }
    ]
  }).items[0]!;
  const select = vi.fn();
  render(
    <MetricInventoryDetails
      item={item}
      keys={keys}
      values={keys}
      tag={undefined}
      setTag={vi.fn()}
      close={vi.fn()}
      select={select}
    />
  );
  expect(screen.getByRole('heading', { name: 'jobs.events' })).toBeVisible();
  expect(screen.getByText('explore.metricInventory.types.queryName').nextElementSibling).toHaveTextContent(
    'jobs_events'
  );
  expect(screen.getByText('explore.metricInventory.types.submission').nextElementSibling).toHaveTextContent(
    'explore.metricInventory.types.values.rate'
  );
  expect(screen.getByText('explore.metricInventory.types.queryValue').nextElementSibling).toHaveTextContent(
    'explore.metricInventory.types.values.number'
  );
  expect(screen.getByText('explore.metricInventory.fields.declaredType').nextElementSibling).toHaveTextContent(
    'updown_counter'
  );
  fireEvent.click(screen.getByRole('button', { name: 'explore.metricInventory.useMetric' }));
  expect(select).toHaveBeenCalledOnce();
});

it('opens a colliding original under its native name', () => {
  const empty = { state: 'ready' as const, items: [], truncated: false };
  render(
    <MetricInventoryDetails
      item={{ metricName: 'collision_alias', family: null, originalNameAmbiguous: true }}
      keys={empty}
      values={empty}
      tag={undefined}
      setTag={vi.fn()}
      close={vi.fn()}
      select={vi.fn()}
    />
  );
  expect(screen.getByRole('heading', { name: 'collision_alias' })).toBeVisible();
  expect(screen.getByText('explore.metricInventory.fields.originalName').nextElementSibling).toHaveTextContent(
    'explore.metricInventory.types.mixedNames'
  );
});

it.each(['reported', 'partial'] as const)('shows a %s sketch declaration with its histogram query type', basis => {
  const empty = { state: 'ready' as const, items: [], truncated: false };
  const item = parseMetricInventory({
    source: 'greptime-inventory',
    context: null,
    limit: 1,
    truncated: false,
    items: [
      {
        metricName: 'sizes',
        family: null,
        typeInfo: { submissionType: 'distribution', basis, temporality: 'delta', queryValueType: 'histogram' }
      }
    ]
  }).items[0]!;
  render(
    <MetricInventoryDetails
      item={item}
      keys={empty}
      values={empty}
      tag={undefined}
      setTag={vi.fn()}
      close={vi.fn()}
      select={vi.fn()}
    />
  );
  const submission = screen.getByText('explore.metricInventory.types.submission').nextElementSibling;
  expect(submission).toHaveTextContent('explore.metricInventory.types.values.distribution');
  expect(submission).toHaveTextContent('explore.metricInventory.types.basis.' + basis);
  expect(screen.queryByText('explore.metricInventory.types.distributionOrigin')).toBeNull();
  expect(screen.getByText('explore.metricInventory.types.queryValue').nextElementSibling).toHaveTextContent(
    'explore.metricInventory.types.values.histogram'
  );
});

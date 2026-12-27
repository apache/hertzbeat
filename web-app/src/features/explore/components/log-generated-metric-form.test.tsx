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

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { LogGeneratedMetricForm } from './log-generated-metric-form';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);

it('saves an event count without a numeric field or implicit groups', async () => {
  const save = vi.fn();
  render(<LogGeneratedMetricForm busy={false} save={save} cancel={vi.fn()} />);
  expect(screen.getByLabelText('explore.logGenerated.name')).toHaveFocus();
  fireEvent.change(screen.getByLabelText('explore.logGenerated.name'), { target: { value: 'logs_orders' } });
  fireEvent.change(screen.getByLabelText('explore.logGenerated.filter'), { target: { value: 'service:orders' } });
  fireEvent.click(screen.getByText('common.save'));
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith({
      name: 'logs_orders',
      query: 'service:orders',
      enabled: true,
      groups: [],
      measure: null,
      percentiles: false
    })
  );
});

it('preserves metric name and numeric source through a filter edit', async () => {
  const save = vi.fn();
  const metric = {
    name: 'logs_latency',
    query: '*',
    enabled: true,
    groups: ['@region'],
    measure: '@latency',
    percentiles: true
  };
  render(<LogGeneratedMetricForm metric={metric} busy={false} save={save} cancel={vi.fn()} />);
  expect(screen.getByLabelText('explore.logGenerated.filter')).toHaveFocus();
  expect(screen.getByLabelText('explore.logGenerated.name')).toBeDisabled();
  expect(screen.getByLabelText('explore.logGenerated.measure')).toBeDisabled();
  fireEvent.change(screen.getByLabelText('explore.logGenerated.filter'), { target: { value: 'service:billing' } });
  fireEvent.click(screen.getByText('common.save'));
  await waitFor(() => expect(save).toHaveBeenCalledWith({ ...metric, query: 'service:billing' }));
});

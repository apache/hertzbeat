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
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MetricRowHints } from './metric-row-query-help';
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);
describe('contextual metric hints', () => {
  it('does not add an explanation disclosure for a default query', () => {
    const { container } = render(<MetricRowHints row={{ refId: 'a', metric: 'cpu' }} />);
    expect(container).toBeEmptyDOMElement();
  });
  it('offers a focusable tooltip only for an active non-obvious mode', async () => {
    const { container } = render(<MetricRowHints row={{ refId: 'a', metric: 'cpu', aggregation: 'count' }} />);
    expect(screen.queryByText('exploreMetric.countSeriesHint')).toBeNull();
    fireEvent.focus(screen.getByRole('button', { name: 'explore.metricComposition.queryHelp' }));
    expect(await screen.findByRole('tooltip')).toHaveTextContent('exploreMetric.countSeriesHint');
    expect(container.querySelector('details')).toBeNull();
    expect(screen.queryByText('exploreMetric.identityGroupingHint')).toBeNull();
  });
});

it('shows the hint on the first pointer click without focus toggling it closed', async () => {
  render(<MetricRowHints row={{ refId: 'a', metric: 'cpu', aggregation: 'count' }} />);
  const button = screen.getByRole('button', { name: 'explore.metricComposition.queryHelp' });
  fireEvent.focus(button);
  await waitFor(() => expect(button).toHaveClass('ant-tooltip-open'));
  fireEvent.click(button);
  await waitFor(() => expect(button).toHaveClass('ant-tooltip-open'));
});

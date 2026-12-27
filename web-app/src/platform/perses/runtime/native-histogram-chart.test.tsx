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

import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { NativeHistogramChart } from './native-histogram-chart';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('./native-histogram-plot', () => ({
  default: ({ samples }: { samples: { histogram: { count: number } }[] }) => (
    <output>{samples[0]?.histogram.count}</output>
  )
}));

it('plots a measured zero when the first histogram series has no samples', async () => {
  const empty = { key: 'empty', name: 'Empty', labels: {}, histograms: [] };
  const zero = {
    key: 'sampled',
    name: 'Sampled',
    labels: {},
    histograms: [{ timestamp: 1234, histogram: { count: 0, sum: '0', buckets: [] } }]
  };
  const view = render(
    <NativeHistogramChart mode="histogram" series={[empty, zero]}>
      Trend
    </NativeHistogramChart>
  );
  expect(await screen.findByText('0')).toBeVisible();
  view.rerender(<NativeHistogramChart series={[empty]}>Trend</NativeHistogramChart>);
  expect(screen.getByRole('status')).toHaveTextContent('explore.metricComposition.noOutputs');
});

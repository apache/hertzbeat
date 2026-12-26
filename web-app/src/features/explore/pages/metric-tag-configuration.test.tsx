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
import { MetricTagConfiguration } from './metric-tag-configuration';

const basis = vi.hoisted(() => ({
  data: { receipt: 'cached' },
  isFetching: true,
  isError: false
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../controller/use-metric-tag-policy', () => ({
  useMetricTagInventory: () => ({ basis, workspace: 'shop' })
}));
vi.mock('../controller/use-metric-inventory', () => ({
  useMetricInventory: () => ({ state: 'ready', data: { items: [] } })
}));
vi.mock('./metric-tag-policy-editor', () => ({
  MetricTagPolicyEditor: ({ base }: { base: { receipt: string } }) => <button>{base.receipt}</button>
}));

it('waits for the current revision before offering edits on reopen', () => {
  const props = {
    initial: ['workers'],
    window: { from: 100, to: 200 },
    query: { signal: 'metrics' as const, timeRange: 'last-30m' as const },
    close: vi.fn()
  };
  const { rerender } = render(<MetricTagConfiguration {...props} />);
  expect(screen.getByText('common.loading')).toBeVisible();
  expect(screen.queryByRole('button', { name: 'cached' })).toBeNull();
  basis.data = { receipt: 'restored' };
  basis.isFetching = false;
  rerender(<MetricTagConfiguration {...props} />);
  expect(screen.getByRole('button', { name: 'restored' })).toBeVisible();
});

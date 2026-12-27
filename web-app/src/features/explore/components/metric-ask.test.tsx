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

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeAll, afterEach, expect, it, vi } from 'vitest';
import type { MetricPlan } from '@/platform/perses';
import { MetricAsk } from './metric-ask';
import type { MetricAskResult } from '../model/metric-ask';

const requestProposal = vi.fn<() => Promise<MetricAskResult>>();
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
const row = { refId: 'a', metric: 'level' };
const plan: MetricPlan = { version: 1, queries: [row], formulas: [] };
const scope = { start: 100, end: 200 };
const proposal = {
  state: 'ready' as const,
  row: { metric: 'level', aggregation: 'max' as const, filters: {}, groupBy: ['team'] }
};
beforeAll(async () => {
  await import('./metric-ask-dialog');
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
async function ask() {
  fireEvent.click(screen.getByRole('button', { name: 'explore.metricAsk.ask' }));
  fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'Show the maximum level by team' } });
  fireEvent.click(screen.getByRole('button', { name: 'explore.metricAsk.generate' }));
}
it('invalidates an in-flight proposal when the source scope changes', async () => {
  let finish!: (value: typeof proposal) => void;
  requestProposal.mockImplementationOnce(
    () =>
      new Promise(resolve => {
        finish = resolve;
      })
  );
  const onChange = vi.fn();
  const view = render(
    <MetricAsk requestProposal={requestProposal} identity="mine" {...{ plan, row, scope, onChange }} />
  );
  await ask();
  view.rerender(
    <MetricAsk
      requestProposal={requestProposal}
      identity="mine"
      {...{ plan, row, onChange }}
      scope={{ ...scope, serviceName: 'changed' }}
    />
  );
  await act(async () => {
    finish(proposal);
    await Promise.resolve();
  });
  expect(screen.getByRole('status')).toHaveTextContent('explore.metricAsk.stale');
  expect(screen.queryByRole('button', { name: 'explore.metricAsk.apply' })).toBeNull();
  expect(onChange).not.toHaveBeenCalled();
});
it('applies once to the latest plan including unrelated edits', async () => {
  requestProposal.mockResolvedValueOnce(proposal);
  const onChange = vi.fn();
  const view = render(
    <MetricAsk requestProposal={requestProposal} identity="mine" {...{ plan, row, scope, onChange }} />
  );
  await ask();
  await screen.findByRole('button', { name: 'explore.metricAsk.apply' });
  const other = { refId: 'b', metric: 'unsaved' };
  view.rerender(
    <MetricAsk
      requestProposal={requestProposal}
      identity="mine"
      {...{ row, scope, onChange }}
      plan={{ ...plan, queries: [row, other] }}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: 'explore.metricAsk.apply' }));
  await waitFor(() => expect(onChange).toHaveBeenCalledOnce());
  expect(onChange.mock.calls[0]?.[0].queries).toEqual([{ ...row, aggregation: 'max', groupBy: 'team' }, other]);
});

it('shows the retained fixed average and locked scope before applying the proposal', async () => {
  const source = { ...row, rollupPlan: { mode: 'fixed' as const, aggregation: 'avg' as const, intervalSeconds: 60 } };
  const locked = { ...scope, serviceName: 'orders', serviceNamespace: 'retail', environment: 'test' };
  const onChange = vi.fn();
  requestProposal.mockResolvedValueOnce({ ...proposal, row: { ...proposal.row, filters: { lane: 'stable' } } });
  render(
    <MetricAsk
      requestProposal={requestProposal}
      identity="mine"
      row={source}
      plan={{ ...plan, queries: [source] }}
      scope={locked}
      onChange={onChange}
    />
  );
  await ask();
  await screen.findByRole('button', { name: 'explore.metricAsk.apply' });
  const expression = screen.getByLabelText('explore.metricAsk.expression');
  expect(expression).toHaveTextContent('max:level{lane = "stable"} by {team}');
  expect(expression).toHaveTextContent('avg(60 s)');
  expect(expression).toHaveTextContent('service_name = "orders"');
  expect(expression).toHaveTextContent('service_namespace = "retail"');
  expect(expression).toHaveTextContent('deployment_environment_name = "test"');
  expect(onChange).not.toHaveBeenCalled();
});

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

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, afterEach, expect, it, vi } from 'vitest';
import type { LogAskContext } from '../model/log-ask';
import { LogAsk } from './log-ask';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: { preset?: string; zone?: string }) =>
      values?.preset ? [key, values.preset, values.zone].join(' ') : key
  })
}));
beforeAll(async () => {
  await import('./log-ask-dialog');
});
afterEach(cleanup);
const ready = { state: 'ready' as const, search: '(message:a OR message:b) AND status:ERROR', matchedCount: 2 };
function context(): LogAskContext {
  return {
    scope: { start: '10', end: '50' },
    identity: 'mine',
    literal: false,
    timeZone: 'UTC',
    request: vi.fn().mockResolvedValue(ready),
    apply: vi.fn()
  };
}
function click(key: string) {
  fireEvent.click(screen.getByRole('button', { name: key }));
}
async function generate() {
  click('explore.metricAsk.ask');
  fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'Show errors' } });
  click('explore.metricAsk.generate');
}
it('requires an explicit apply and displays the complete proposed expression', async () => {
  const ctx = context();
  render(<LogAsk context={ctx} />);
  await generate();
  expect(await screen.findByLabelText('explore.metricAsk.expression')).toHaveTextContent(ready.search);
  expect(ctx.apply).not.toHaveBeenCalled();
  click('explore.logAsk.apply');
  expect(ctx.apply).toHaveBeenCalledExactlyOnceWith(ready.search, undefined);
});
it('discards a late response on a workspace, draft or time change', async () => {
  const ctx = context();
  let finish!: (r: typeof ready) => void;
  vi.mocked(ctx.request).mockImplementation(
    () =>
      new Promise(resolve => {
        finish = resolve;
      })
  );
  const view = render(<LogAsk context={ctx} />);
  await generate();
  const signal = vi.mocked(ctx.request).mock.calls[0]![2];
  view.rerender(<LogAsk context={{ ...ctx, identity: 'other' }} />);
  expect(signal.aborted).toBe(true);
  await act(() => Promise.resolve(ready).then(finish));
  expect(screen.queryByText('explore.logAsk.apply')).not.toBeInTheDocument();
});
it('preserves an existing literal search and its value', async () => {
  const ctx = { ...context(), literal: true };
  render(<LogAsk context={ctx} />);
  click('explore.metricAsk.ask');
  expect(await screen.findByText('explore.logAsk.literal')).toHaveAttribute('role', 'status');
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  click('explore.metricAsk.cancel');
  expect(ctx.request).not.toHaveBeenCalled();
  expect(ctx.apply).not.toHaveBeenCalled();
});
it.each(['disabled', 'wider_window', 'empty', 'model_unavailable', 'storage_unavailable', 'unsupported'] as const)(
  'leaves the draft editable on %s',
  async state => {
    const ctx = context();
    vi.mocked(ctx.request).mockResolvedValue({ state });
    render(<LogAsk context={ctx} />);
    await generate();
    expect(
      await screen.findByText(`explore.${state === 'model_unavailable' ? 'metricAsk' : 'logAsk'}.${state}`)
    ).toBeInTheDocument();
    expect(screen.queryByText('explore.logAsk.apply')).not.toBeInTheDocument();
    expect(ctx.apply).not.toHaveBeenCalled();
  }
);

it('shows the proposed time separately and applies both draft changes together', async () => {
  const ctx = context();
  const window = { preset: 'last-15m' as const, start: 1_100_000, end: 2_000_000 };
  vi.mocked(ctx.request).mockResolvedValue({ ...ready, state: 'ready_with_time', window });
  render(<LogAsk context={ctx} />);
  await generate();
  expect(await screen.findByText('explore.logAsk.timeWindow explore.timeRanges.last-15m UTC')).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('explore.logAsk.matchedWindow');
  expect(ctx.apply).not.toHaveBeenCalled();
  click('explore.logAsk.apply');
  expect(ctx.apply).toHaveBeenCalledExactlyOnceWith(ready.search, window);
});

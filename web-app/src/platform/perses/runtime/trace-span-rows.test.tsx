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
import { ConfigProvider } from 'antd';
import { afterEach, expect, it, vi } from 'vitest';
import type { HertzBeatTraceColumn } from './perses-trace-display';
import { TraceSpanRows } from './trace-span-rows';
import type { TraceSpanRow } from '../datasource/hertzbeat-trace-analytics-schema';
afterEach(cleanup);
const row: TraceSpanRow = {
  traceId: '0123456789abcdef0123456789abcdef',
  spanId: '0123456789abcdef',
  parentSpanId: null,
  serviceName: 'checkout',
  serviceNamespace: null,
  environment: null,
  operationName: 'GET /checkout',
  spanKind: 'SERVER',
  status: 'UNSET',
  startTimeUnixNano: '1750000000123456789',
  durationNanos: '100'
};
const data = { content: [row], totalElements: 1, pageIndex: 0, pageSize: 10, sort: 'newest' as const };
const display = { columns: ['traceName' as const], density: 'compact' as const };
it('renders operation text without a misleading disabled action when selection is unsupported', () => {
  render(<TraceSpanRows data={data} display={display} enabled />);
  expect(screen.getByText(row.operationName!)).toBeInTheDocument();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});
it('preserves supported selection and its stale-evidence disabled boundary', () => {
  const onOpen = vi.fn();
  const view = render(<TraceSpanRows data={data} display={display} enabled onOpen={onOpen} />);
  fireEvent.click(screen.getByRole('button', { name: row.operationName! }));
  expect(onOpen).toHaveBeenCalledExactlyOnceWith(row);
  view.rerender(<TraceSpanRows data={data} display={display} enabled={false} onOpen={onOpen} />);
  expect(screen.getByRole('button', { name: row.operationName! })).toBeDisabled();
});
it('opens a span from ordinary cells, leaves selected text and the timing tooltip alone, and disables stale rows', () => {
  const onOpen = vi.fn();
  const columns = ['service', 'traceName', 'execution'] satisfies HertzBeatTraceColumn[];
  const props = { data, display: { ...display, columns }, onOpen };
  const view = render(
    <div tabIndex={-1}>
      <TraceSpanRows {...props} enabled />
    </div>
  );
  const service = screen.getByText('checkout');
  fireEvent.click(service);
  expect(onOpen).toHaveBeenCalledExactlyOnceWith(row);
  expect(screen.getByRole('button', { name: row.operationName! })).toHaveFocus();
  const range = document.createRange();
  range.selectNodeContents(service);
  const selection = window.getSelection()!;
  selection.removeAllRanges();
  selection.addRange(range);
  expect(selection.isCollapsed).toBe(false);
  try {
    fireEvent.click(service);
    expect(onOpen).toHaveBeenCalledTimes(1);
  } finally {
    selection.removeAllRanges();
  }
  fireEvent.click(view.container.querySelector('[data-column-id="execution"] [tabindex]')!);
  expect(onOpen).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: row.operationName! }));
  expect(onOpen).toHaveBeenCalledTimes(2);
  view.rerender(<TraceSpanRows {...props} enabled={false} />);
  fireEvent.click(service);
  expect(onOpen).toHaveBeenCalledTimes(2);
});

it.each([
  ['182416041', '182.42 ms'],
  ['1280000000', '1.28 s'],
  ['1234', '1.23 μs'],
  ['1', '1 ns'],
  ['999', '999 ns'],
  ['0', '0 ns'],
  [null, '—']
])('formats duration %s compactly without losing exact evidence', (durationNanos, label) => {
  render(
    <TraceSpanRows
      data={{ ...data, content: [{ ...row, durationNanos }] }}
      display={{ ...display, columns: ['duration'] }}
      enabled
    />
  );
  const value = screen.getByText(label);
  if (durationNanos === null) expect(value).not.toHaveAttribute('title');
  else expect(value).toHaveAttribute('title', `${durationNanos} ns`);
});

it('identifies the applied server sort and the sampled millisecond in the selected time zone', () => {
  const columns = ['startTime', 'duration'] satisfies HertzBeatTraceColumn[];
  const view = render(<TraceSpanRows data={data} display={{ ...display, columns }} enabled timeZone="UTC" />);
  expect(view.container.querySelector('th[aria-sort="descending"]')).toHaveAttribute('data-column-id', 'startTime');
  expect(view.container.querySelector('time')?.getAttribute('aria-label')).toMatch(/15:06:40\.123/u);
  view.rerender(
    <TraceSpanRows
      data={{ ...data, sort: 'duration_desc' }}
      display={{ ...display, columns }}
      enabled
      timeZone="Asia/Shanghai"
    />
  );
  expect(view.container.querySelector('th[aria-sort="descending"]')).toHaveAttribute('data-column-id', 'duration');
  expect(view.container.querySelector('time')).toHaveTextContent(/23:06:40\.123/u);
});

it('shows the whole trace and each service share when the breakdown receives keyboard focus', async () => {
  const services = [
    { service: 'checkout', nanos: '45000000' },
    { service: 'payment', nanos: '30000000' }
  ];
  const withTiming = { ...row, display: { httpStatus: null, execution: { state: 'complete' as const, services } } };
  render(
    <ConfigProvider theme={{ token: { motion: false } }}>
      <TraceSpanRows
        data={{ ...data, content: [withTiming] }}
        display={{ ...display, columns: ['execution'] }}
        enabled
      />
    </ConfigProvider>
  );
  fireEvent.focus(screen.getByRole('img'));
  const tip = await screen.findByRole('tooltip');
  expect(tip).toHaveTextContent('75 ms');
  expect(tip).toHaveTextContent('checkout');
  expect(tip).toHaveTextContent('45 ms');
  expect(tip).toHaveTextContent('60%');
  fireEvent.keyDown(screen.getByRole('img'), { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
});

it('explains a missing breakdown to a keyboard user', async () => {
  render(<TraceSpanRows data={data} display={{ ...display, columns: ['execution'] }} enabled />);
  const missing = screen.getByText('—');
  fireEvent.focus(missing);
  expect(await screen.findByRole('tooltip')).toHaveTextContent(missing.getAttribute('aria-label')!);
});

it('marks the actual service and shows the same color in the execution breakdown', () => {
  const displayRow = {
    ...row,
    display: {
      httpStatus: 503,
      httpMethod: 'PATCH',
      execution: { state: 'complete' as const, services: [{ service: row.serviceName!, nanos: '100' }] }
    }
  };
  const view = render(
    <TraceSpanRows
      data={{ ...data, content: [displayRow] }}
      display={{ ...display, columns: ['service', 'traceName', 'execution', 'httpMethod', 'httpStatus', 'errorCount'] }}
      paletteMode="categorical"
      enabled
    />
  );
  const mark = view.container.querySelector<HTMLElement>('td[data-column-id="service"] [aria-hidden]');
  const segment = screen.getByRole('img').firstElementChild as HTMLElement;
  expect(mark?.style.backgroundColor).toBe(segment.style.backgroundColor);
  expect(view.container.querySelector('td[data-column-id="traceName"] [aria-hidden]')).toBeNull();
  expect(view.container.querySelector('td[data-column-id="httpMethod"]')).toHaveTextContent('PATCH');
  expect(screen.getByText('503')).toHaveAttribute('data-family', '5');
  expect(view.container.querySelector('td[data-column-id="errorCount"]')).toHaveTextContent('0');
});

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
import type { FindingSnapshot } from '../model/log-finding';
import type { LogRow } from '../model/explore-signal-contract';
import { LogFindingActions } from './log-finding-actions-context';
import { LogRecordFindingActions } from './log-record-finding-actions';

afterEach(cleanup);
const source =
  '{"logRecordUid":"row-two","timeUnixNano":"1100000001","observedTimeUnixNano":null,' +
  '"severityNumber":9,"severityText":"INFO","body":"Order","traceFlags":null,"traceId":null,"spanId":null,' +
  '"attributes":{"id":9007199254740993,"amount":1.0000000000000000000000000001},' +
  '"resource":null,"resourceSchemaUrl":null,"instrumentationScope":null,"scopeSchemaUrl":null,"droppedAttributesCount":0}';
const row = JSON.parse(source) as LogRow;
function display(recordSource: string | undefined, displayed = row) {
  const capture = vi.fn();
  const query = { signal: 'logs', timeRange: 'last-30m', source: 'self', timeZone: 'UTC' } as const;
  render(
    <LogFindingActions.Provider value={{ capture, pending: false, open: vi.fn(), queryCell: undefined }}>
      <LogRecordFindingActions
        query={query}
        timeWindow={{ from: 1000, to: 1200 }}
        row={displayed}
        current
        recordSource={recordSource}
      />
    </LogFindingActions.Provider>
  );
  return capture;
}

it('uses the clicked record text for private capture', () => {
  const capture = display(source);
  expect(capture).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button'));
  const item = capture.mock.calls[0]![0] as FindingSnapshot;
  expect(item.snapshot).toContain(source);
  expect(JSON.parse(item.snapshot)).toMatchObject({
    kind: 'log',
    title: 'Order',
    query: { source: 'self', start: 1000, end: 1200 }
  });
});

it.each([
  undefined,
  source.replace('row-two', 'row-one'),
  source.replace('"resource":null', '"future":42,"resource":null')
])('disables capture when the exact displayed record cannot be captured', original => {
  const capture = display(original);
  for (const button of screen.getAllByRole('button')) {
    expect(button).toBeDisabled();
    fireEvent.click(button);
  }
  expect(capture).not.toHaveBeenCalled();
});

it('omits capture for the UID-less live transport', () => {
  display(undefined, { ...row, logRecordUid: null });
  expect(screen.queryAllByRole('button')).toEqual([]);
});

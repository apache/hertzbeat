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

import { cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, expect, it } from 'vitest';
import { LogReturnFocus, useLogReturnFocus, useReturnedLogRow } from './use-log-return-focus';
import { parseExploreQuery, buildExplorePath } from '../model/explore-model';

const reader = { workspaceId: 'first', username: 'alice' };
afterEach(cleanup);
const list = 'signal=logs&timeRange=last-30m&start=10000&end=20000&timeZone=UTC';
const detail =
  list +
  '&logRecordUid=event-2&returnTo=' +
  encodeURIComponent(buildExplorePath(parseExploreQuery(new URLSearchParams(list))));

const identity = { traceId: 'a'.repeat(32), spanId: 'b'.repeat(16) };
const linked = detail + '&' + new URLSearchParams(identity).toString();
const trace =
  'signal=traces&timeRange=last-30m&start=10000&end=20000&timeZone=UTC&traceId=' +
  identity.traceId +
  '&returnTo=' +
  detail.split('&returnTo=')[1];
function Rows({ reversed }: { reversed: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const ids = reversed ? ['event-2', 'event-1'] : ['event-1', 'event-2'];
  useReturnedLogRow(
    ref,
    ids.map(logRecordUid => ({ logRecordUid, ...identity })),
    true
  );
  return (
    <div ref={ref}>
      {ids.map((id, index) => (
        <button key={id} tabIndex={-1} data-log-index={index}>
          {id}
        </button>
      ))}
    </div>
  );
}
function Fixture({
  path,
  reversed = false,
  actor = reader
}: {
  path: string;
  reversed?: boolean;
  actor?: typeof reader | null;
}) {
  const query = parseExploreQuery(new URLSearchParams(path));
  const restore = useLogReturnFocus(query, actor ?? undefined);
  return (
    <>
      <button>Elsewhere</button>
      <LogReturnFocus.Provider value={restore}>
        {query.signal === 'logs' && !query.logRecordUid && <Rows reversed={reversed} />}
      </LogReturnFocus.Provider>
    </>
  );
}

it('focuses the returned log by identity after reordering, only once', async () => {
  const view = render(<Fixture path={detail} />);
  view.rerender(<Fixture path={list} reversed />);
  await waitFor(() => expect(screen.getByText('event-2')).toHaveFocus());
  screen.getByText('Elsewhere').focus();
  view.rerender(<Fixture path={list} />);
  expect(screen.getByText('Elsewhere')).toHaveFocus();
});
it('leaves unrelated results and user-selected controls alone', () => {
  const view = render(<Fixture path={detail} />);
  view.rerender(<Fixture path={list + '&query=other'} />);
  expect(screen.getByText('event-2')).not.toHaveFocus();
  view.rerender(<Fixture path={detail} />);
  screen.getByText('Elsewhere').focus();
  view.rerender(<Fixture path={list} />);
  expect(screen.getByText('Elsewhere')).toHaveFocus();
});

it('returns from the same whole trace to the originating record and consumes it once', () => {
  const view = render(<Fixture path={list} />);
  view.rerender(<Fixture path={linked} />);
  view.rerender(<Fixture path={trace} />);
  view.rerender(<Fixture path={list} reversed />);
  const row = screen.getByText('event-2');
  expect(row).toHaveFocus();
  row.blur();
  view.rerender(<Fixture path={list} />);
  expect(row).not.toHaveFocus();
});

it.each([{ ...reader, username: 'bob' }, { ...reader, workspaceId: 'second' }, undefined])(
  'drops the pending return across a reader or workspace change to %j',
  peer => {
    const view = render(<Fixture path={detail} />);
    view.rerender(<Fixture path={detail} actor={peer ?? null} />);
    view.rerender(<Fixture path={list} actor={peer ?? null} />);
    expect(screen.getByText('event-2')).not.toHaveFocus();
  }
);

it.each([list + '&query=changed', trace.replace(identity.traceId, 'd'.repeat(32)), list + '&source=self'])(
  'discards a pending row after an unrelated visit to %s',
  other => {
    const view = render(<Fixture path={linked} />);
    view.rerender(<Fixture path={other} />);
    view.rerender(<Fixture path={list} />);
    expect(screen.getByText('event-2')).not.toHaveFocus();
  }
);

it('does not arm an external detail opened from the other telemetry source', () => {
  const view = render(<Fixture path={list + '&source=self'} />);
  view.rerender(<Fixture path={detail} />);
  view.rerender(<Fixture path={list} />);
  expect(screen.getByText('event-2')).not.toHaveFocus();
});

function pendingVisit() {
  const rows = [{ logRecordUid: 'event-2', ...identity }];
  const host = document.createElement('div');
  const row = document.createElement('button');
  row.dataset.logIndex = '0';
  row.tabIndex = -1;
  document.body.append(host);
  const view = renderHook((path: string) => useLogReturnFocus(parseExploreQuery(new URLSearchParams(path)), reader), {
    initialProps: list
  });
  const stale = view.result.current;
  view.rerender(linked);
  view.rerender(list);
  return { view, stale, host, row, rows };
}

it('keeps the active return until virtual rows mount and ignores earlier list callbacks', async () => {
  const { view, stale, host, row, rows } = pendingVisit();
  try {
    host.append(row);
    stale(host, rows);
    expect(row).not.toHaveFocus();
    row.remove();
    const cancel = view.result.current(host, rows);
    cancel?.();
    const retry = view.result.current(host, rows);
    host.append(row);
    await waitFor(() => expect(row).toHaveFocus());
    retry?.();
  } finally {
    host.remove();
  }
});

it('never restores from a list callback after unmount', () => {
  const { view, host, row, rows } = pendingVisit();
  try {
    const restore = view.result.current;
    view.unmount();
    host.append(row);
    restore(host, rows);
    expect(row).not.toHaveFocus();
  } finally {
    host.remove();
  }
});

it('does not focus a reused uid for a different span', () => {
  const { view, host, row, rows } = pendingVisit();
  try {
    host.append(row);
    view.result.current(host, [{ ...rows[0]!, spanId: 'c'.repeat(16) }]);
    expect(row).not.toHaveFocus();
  } finally {
    host.remove();
  }
});

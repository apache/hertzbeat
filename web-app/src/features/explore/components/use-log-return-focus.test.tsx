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

import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, expect, it } from 'vitest';
import { LogReturnFocus, useLogReturnFocus, useReturnedLogRow } from './use-log-return-focus';
import { parseExploreQuery, buildExplorePath } from '../model/explore-model';

afterEach(cleanup);
const list = 'signal=logs&timeRange=last-30m&start=10000&end=20000';
const detail =
  list +
  '&logRecordUid=event-2&returnTo=' +
  encodeURIComponent(buildExplorePath(parseExploreQuery(new URLSearchParams(list))));

function Rows({ reversed }: { reversed: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const ids = reversed ? ['event-2', 'event-1'] : ['event-1', 'event-2'];
  useReturnedLogRow(
    ref,
    ids.map(logRecordUid => ({ logRecordUid })),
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
function Fixture({ path, reversed = false }: { path: string; reversed?: boolean }) {
  const query = parseExploreQuery(new URLSearchParams(path));
  const restore = useLogReturnFocus(query);
  return (
    <>
      <button>Elsewhere</button>
      <LogReturnFocus.Provider value={restore}>
        {path !== detail && <Rows reversed={reversed} />}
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

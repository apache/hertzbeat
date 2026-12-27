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

import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { SessionContext } from '@/core/auth/session-context';
import { SignalResultTable } from './signal-result-table';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
const field = '["field","attributes",["private.query.field"]]';
function table(ids: string[], tableId?: string, workspaceId = 'one', username = 'operator') {
  return (
    <SessionContext.Provider
      value={{
        loading: false,
        retry: vi.fn(),
        session: {
          authenticated: true,
          username,
          workspaceId,
          roles: [],
          expiresAt: null
        }
      }}
    >
      <div>
        <SignalResultTable
          tableView={tableId ? { id: tableId } : undefined}
          columns={ids.map(id => ({ id, label: 'private label ' + id }))}
        >
          <tbody>
            <SignalResultTable.Row>
              {ids.map(id => (
                <td key={id}>private row {id}</td>
              ))}
            </SignalResultTable.Row>
          </tbody>
        </SignalResultTable>
      </div>
    </SessionContext.Provider>
  );
}
const order = (root: HTMLElement) => Array.from(root.querySelectorAll('th'), cell => cell.dataset.columnId);
const edit = (root: HTMLElement, control: string, key: string) =>
  fireEvent.keyDown(root.querySelector('th ' + control)!, { key });

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

it('merges surviving schema fields, clamps widths and isolates mounted workspace, user and table changes', () => {
  const view = render(table(['series', 'latest', 'min'], 'metrics.summary'));
  edit(view.container, '[data-column-drag]', 'ArrowRight');
  edit(view.container, '[data-column-resize]', 'Home');
  const key = sessionStorage.key(0)!;
  expect(JSON.parse(sessionStorage.getItem(key)!)).toEqual({
    order: ['latest', 'series', 'min'],
    widths: { latest: 64 }
  });
  expect(JSON.stringify(sessionStorage)).not.toMatch(/private/);
  view.unmount();
  sessionStorage.setItem(
    key,
    JSON.stringify({ order: ['min', 'old', 'min', 'latest'], widths: { latest: 9999, min: 'bad', old: 800 } })
  );
  const next = render(table(['latest', 'min', 'new'], 'metrics.summary'));
  expect(order(next.container)).toEqual(['min', 'latest', 'new']);
  expect(next.container.querySelectorAll('col')[1]).toHaveStyle({ width: '2000px' });
  for (const args of [
    ['metrics.summary', 'two', 'operator'],
    ['metrics.summary', 'one', 'other'],
    ['metrics.samples', 'one', 'operator']
  ]) {
    next.rerender(table(['latest', 'min', 'new'], args[0], args[1], args[2]));
    expect(order(next.container)).toEqual(['latest', 'min', 'new']);
    expect(next.container.querySelector('col')!.style.width).toBe('');
  }
});

it('keeps opaque query-derived columns editable in memory without persisting their IDs or values', () => {
  const view = render(table([field, 'count']));
  edit(view.container, '[data-column-resize]', 'End');
  edit(view.container, '[data-column-drag]', 'ArrowRight');
  expect(order(view.container)).toEqual(['count', field]);
  expect(view.container.querySelectorAll('col')[1]).toHaveStyle({ width: '2000px' });
  expect(view.container.querySelectorAll('td')[1]).toHaveTextContent(field);
  expect(sessionStorage.length).toBe(0);
});

it('remeasures responsive siblings at a new viewport without saving their measured widths', () => {
  let notify = () => {};
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        notify = callback;
      }
      observe() {}
      disconnect() {}
    }
  );
  const view = render(table(['series', 'latest'], 'metrics.summary'));
  const header = view.container.querySelectorAll('th')[1]!;
  let natural = 170;
  vi.spyOn(header, 'getBoundingClientRect').mockImplementation(() => ({ width: natural }) as DOMRect);
  edit(view.container, '[data-column-resize]', 'Home');
  expect(view.container.querySelectorAll('col')[1]).toHaveStyle({ width: '170px' });
  natural = 55;
  Object.defineProperty(view.container.querySelector('table')!.parentElement!, 'clientWidth', { value: 360 });
  act(notify);
  expect(view.container.querySelectorAll('col')[0]).toHaveStyle({ width: '64px' });
  expect(view.container.querySelectorAll('col')[1]).toHaveStyle({ width: '55px' });
  expect(JSON.parse(sessionStorage.getItem(sessionStorage.key(0)!)!).widths).toEqual({ series: 64 });
});

it('keeps subsequent edits usable when a later storage write is denied', () => {
  const view = render(table(['series', 'latest'], 'metrics.summary'));
  edit(view.container, '[data-column-resize]', 'Home');
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('unavailable');
  });
  edit(view.container, '[data-column-resize]', 'End');
  edit(view.container, '[data-column-drag]', 'ArrowRight');
  expect(order(view.container)).toEqual(['latest', 'series']);
  expect(view.container.querySelectorAll('col')[1]).toHaveStyle({ width: '2000px' });
});

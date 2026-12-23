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

import { act, render } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { expect, it } from 'vitest';
import { ActiveLocationKey } from '@/shared/navigation/active-location-key';
import { useAlertGroupQueryController } from './use-alert-group-query-controller';

function renderSearch(search: string, departing = false) {
  let controller: ReturnType<typeof useAlertGroupQueryController>;
  function Probe() {
    controller = useAlertGroupQueryController();
    return null;
  }
  const router = createMemoryRouter([{ path: '*', element: <Probe /> }], { initialEntries: ['/groups' + search] });
  const view = render(
    <ActiveLocationKey.Provider value={() => (departing ? 'next-entry' : router.state.location.key)}>
      <RouterProvider router={router} />
    </ActiveLocationKey.Provider>
  );
  return {
    unmount: view.unmount,
    leave: () => {
      departing = true;
    },
    read: () => router.state.location.search,
    correct: () => act(() => controller.replacePageIndex(0))
  };
}

it('does not normalize a filter after leaving the alert group list', () => {
  const search = '?search=%20ops%20&pageIndex=3&pageSize=10';
  const list = renderSearch(search, true);
  expect(list.read()).toBe(search);
  list.unmount();
});

it('only corrects a shortened list while the original history entry owns the URL', () => {
  const search = '?pageIndex=3&pageSize=10&search=ops';
  const list = renderSearch(search);
  const page = list.read();
  expect(new URLSearchParams(page).get('pageIndex')).toBe('3');
  list.leave();
  list.correct();
  expect(list.read()).toBe(page);
  list.unmount();

  const active = renderSearch(search);
  active.correct();
  const current = new URLSearchParams(active.read());
  expect(current.get('pageIndex')).toBe('0');
  expect(current.get('search')).toBe('ops');
  active.unmount();
});

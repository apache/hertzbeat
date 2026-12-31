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

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { ActiveLocationKey } from '@/shared/navigation/active-location-key';
import { useExploreLocationQuery } from './use-canonical-explore-location';

afterEach(cleanup);
function CurrentSearch() {
  useExploreLocationQuery();
  const location = useLocation();
  return <output>{location.search + location.hash}</output>;
}

it.each(['traces', 'logs', 'metrics'])('does not normalize %s over the next history entry', signal => {
  const search = '?signal=' + signal;
  render(
    <MemoryRouter initialEntries={[{ pathname: '/explore', search, key: 'left', hash: '#focus' }]}>
      <ActiveLocationKey.Provider value={() => 'topology'}>
        <CurrentSearch />
      </ActiveLocationKey.Provider>
    </MemoryRouter>
  );
  expect(screen.getByRole('status').textContent).toBe(search + '#focus');
});

it('normalizes the active signal in place and keeps the current fragment', () => {
  render(
    <MemoryRouter
      initialEntries={[{ pathname: '/explore', search: '?signal=metrics', key: 'current', hash: '#focus' }]}
    >
      <ActiveLocationKey.Provider value={() => 'current'}>
        <CurrentSearch />
      </ActiveLocationKey.Provider>
    </MemoryRouter>
  );
  expect(screen.getByRole('status').textContent).toBe('?signal=metrics&timeRange=last-30m#focus');
});

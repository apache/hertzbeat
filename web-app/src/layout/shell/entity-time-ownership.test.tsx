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

import { render, screen } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router-dom';
import { expect, it, vi } from 'vitest';

import { useSharedTime } from '@/shared/time';
import { HertzBeatShell } from './hertzbeat-shell';

vi.mock('@refinedev/core', () => ({
  useResourceParams: () => ({
    action: 'show',
    resource: {
      name: 'entities',
      meta: {
        shell: {
          capability: 'supported',
          labelKey: 'signalDashboard.title',
          navigation: true,
          order: 25,
          timePolicy: 'none',
          actionTimePolicies: { show: 'global' }
        }
      }
    }
  })
}));
vi.mock('./shell-header', () => ({ ShellHeader: () => null }));
vi.mock('./shell-navigation', () => ({ ShellNavigation: () => null }));
vi.mock('@/shared/investigation', () => ({
  ShellInvestigationProvider: ({ children }: PropsWithChildren) => children
}));

function EntityProbe() {
  const time = useSharedTime();
  return (
    <output aria-label="Entity time">
      {[time.policy, time.headerMode, time.window?.from, time.window?.to, useLocation().search].join('|')}
    </output>
  );
}

it.each([
  ['?source=external', 'global|'],
  ['?source=external&start=3000&end=4000', 'route_owned|exact_window|3000|4000|'],
  ['?source=external&start=3000', 'route_owned|hidden|']
])('keeps shell time consistent with the entity evidence for %s', (search, expected) => {
  const router = createMemoryRouter(
    [{ element: <HertzBeatShell />, children: [{ path: '/entities/:entityId', element: <EntityProbe /> }] }],
    { initialEntries: ['/entities/7' + search] }
  );
  const view = render(<RouterProvider router={router} />);
  try {
    expect(screen.getByLabelText('Entity time').textContent?.startsWith(expected)).toBe(true);
    expect(router.state.location.search).toBe(search);
  } finally {
    view.unmount();
    router.dispose();
  }
});

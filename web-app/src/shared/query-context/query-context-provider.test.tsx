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

import { act, render, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { describe, expect, it } from 'vitest';

import { ActiveLocationKey } from '@/shared/navigation/active-location-key';
import { useQueryContext } from './query-context-context';
import { QueryContextProvider } from './query-context-provider';

describe('QueryContextProvider', () => {
  it('ignores a late normalisation once the router has left the rendered entry', () => {
    const entry = '?environment=prod&signal=logs&serviceName=%20payment%20';
    const routed = renderProvider(['/explore' + entry], 0, () => 'next-entry');
    expect(routed.router.state.location.search).toBe(entry);
  });

  it('keeps a valid entry stable when its only difference is key order', () => {
    const search = '?environment=prod&signal=logs&view=compact&nodeId=node-5';
    const routed = renderProvider(['/explore' + search]);
    expect(routed.router.state.location.search).toBe(search);
  });

  it('still removes duplicate values and trims context keys in a reordered URL', async () => {
    const routed = renderProvider(['/explore?environment=%20prod%20&signal=logs&environment=other']);
    await waitFor(() =>
      expect(new URLSearchParams(routed.router.state.location.search).getAll('environment')).toEqual(['prod'])
    );
    expect(routed.router.state.location.search).toContain('signal=logs');
  });

  it('converges on Router POP and removes sensitive inbound URL fields', async () => {
    const routed = renderProvider(
      [
        '/explore?signal=logs&collectorId=east&serviceName=checkout',
        '/explore?signal=logs&collectorId=west&serviceName=payments&token=leak'
      ],
      1
    );

    await waitFor(() =>
      expect(routed.current().context).toMatchObject({ collectorId: 'west', serviceName: 'payments' })
    );
    await waitFor(() => expect(routed.router.state.location.search).not.toContain('token'));
    await act(async () => routed.router.navigate(-1));
    await waitFor(() =>
      expect(routed.current().context).toMatchObject({ collectorId: 'east', serviceName: 'checkout' })
    );
    await act(async () => routed.router.navigate(1));
    await waitFor(() =>
      expect(routed.current().context).toMatchObject({ collectorId: 'west', serviceName: 'payments' })
    );
    expect(routed.router.state.location.search).not.toContain('token');
  });

  it('pushes canonical hierarchy changes through Router without persisting secrets', async () => {
    const routed = renderProvider(['/explore?signal=metrics&collectorId=east&serviceName=checkout&environment=prod']);
    act(() => routed.current().update({ collectorId: 'west' }));
    await waitFor(() => expect(routed.router.state.location.search).toBe('?signal=metrics&collectorId=west'));
    expect(JSON.stringify(routed.current())).not.toContain('localStorage');
  });

  it('canonicalizes once without losing route state or duplicating history', async () => {
    const routeState = { instrumentationStage: 4, returnTo: 'instrumentation-scope' };
    const routed = renderProvider(
      [
        '/explore?signal=logs&collectorId=previous',
        {
          pathname: '/explore',
          search: '?signal=metrics&serviceName=checkout&collectorId=east&token=must-not-survive',
          hash: '#entity-monitors',
          state: routeState
        }
      ],
      1
    );

    await waitFor(() => expect(routed.router.state.location.search).not.toContain('token'));
    expect(routed.router.state.location.state).toEqual(routeState);
    expect(routed.router.state.location.hash).toBe('#entity-monitors');
    const canonicalLocation = routed.router.state.location;
    await act(async () => void (await Promise.resolve()));
    expect(routed.router.state.location).toEqual(canonicalLocation);

    await act(async () => routed.router.navigate(-1));
    await waitFor(() => expect(routed.router.state.location.search).toContain('collectorId=previous'));
  });
});

function renderProvider(
  entries: Array<string | { pathname: string; search: string; hash?: string; state: unknown }>,
  initialIndex = 0,
  readKey: (() => string) | null = null
) {
  let value: ReturnType<typeof useQueryContext> | undefined;
  function Probe() {
    value = useQueryContext();
    return null;
  }
  const router = createMemoryRouter(
    [
      {
        path: '/explore',
        element: (
          <QueryContextProvider>
            <Probe />
          </QueryContextProvider>
        )
      }
    ],
    { initialEntries: entries, initialIndex }
  );
  const view = render(
    <ActiveLocationKey.Provider value={readKey}>
      <RouterProvider router={router} />
    </ActiveLocationKey.Provider>
  );
  return {
    router,
    unmount: view.unmount,
    current: () => {
      if (!value) throw new Error('query context not mounted');
      return value;
    }
  };
}

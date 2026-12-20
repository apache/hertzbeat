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

import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useTraceReturnFocus } from './use-trace-return-focus';

afterEach(cleanup);

const background = '/explore?signal=traces&start=1000&end=2000&timeZone=UTC';
const detail = `${background}&traceId=${'a'.repeat(32)}&returnTo=${encodeURIComponent(background)}`;
function Harness() {
  const [path, setPath] = useState(background);
  const open = useTraceReturnFocus(path, setPath);
  return (
    <>
      <div data-trace-results tabIndex={-1} aria-label="Results">
        <button onClick={() => open(detail)}>Trace</button>
      </div>
      {path === detail && (
        <div role="dialog">
          <button onClick={() => open(background)}>Close</button>
          <button onClick={() => open('/dashboard')}>Navigate</button>
        </div>
      )}
      <button>Other</button>
    </>
  );
}
describe('trace return focus', () => {
  it('restores the result trigger after explicit return and preserves an active outside focus', async () => {
    render(<Harness />);
    const trigger = screen.getByText('Trace');
    trigger.focus();
    act(() => trigger.click());
    const close = screen.getByText('Close');
    close.focus();
    act(() => close.click());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    act(() => trigger.click());
    const other = screen.getByText('Other');
    other.focus();
    act(() => screen.getByText('Close').click());
    await waitFor(() => expect(document.activeElement).toBe(other));
  });
  it('falls back to the results container if the origin row disappears', async () => {
    render(<Harness />);
    const trigger = screen.getByText('Trace');
    trigger.focus();
    act(() => trigger.click());
    const close = screen.getByText('Close');
    close.focus();
    trigger.remove();
    act(() => close.click());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Results')));
  });
  it('does not restore focus on unrelated navigation', async () => {
    render(<Harness />);
    const trigger = screen.getByText('Trace');
    trigger.focus();
    act(() => trigger.click());
    const navigate = screen.getByText('Navigate');
    navigate.focus();
    act(() => navigate.click());
    await act(async () => Promise.resolve());
    expect(document.activeElement).not.toBe(trigger);
  });
});

describe('dependency investigation return', () => {
  const path = '/topology?depth=1&edgeId=edge%3A1';
  const dependencyResources = { identity: 'call-a', expanded: true, search: 'checkout', sort: 'p99', page: 2 };

  it('restores the originating resource drawer only on the same edge', () => {
    const navigate = vi.fn();
    const state = { serviceMapReturn: { path, dependencyResources }, unrelated: 'data' };
    const { result } = renderHook(() => useTraceReturnFocus(detail, navigate, state));
    act(() => result.current(path));
    expect(navigate).toHaveBeenLastCalledWith(path, { state: { dependencyResources } });
    const other = '/topology?depth=1&edgeId=edge%3A2';
    act(() => result.current(other));
    expect(navigate).toHaveBeenLastCalledWith(other);
  });

  it('keeps the service version pair on its originating node only', () => {
    const node = '/topology?depth=1&nodeId=shop';
    const serviceVersionComparison = { scope: 'shop', baseline: '1.0', comparison: '2.0' };
    const state = { serviceMapReturn: { path: node, serviceVersionComparison }, unrelated: 'drop' };
    const navigate = vi.fn();
    const { result } = renderHook(() => useTraceReturnFocus(detail, navigate, state));
    act(() => result.current(node));
    expect(navigate).toHaveBeenLastCalledWith(node, { state: { serviceVersionComparison } });
    act(() => result.current(path));
    expect(navigate).toHaveBeenLastCalledWith(path);
  });

  it.each(['/explore?signal=logs', '/topology?depth=1&unknown=value'])(
    'does not forward drawer state to a non-canonical destination %s',
    next => {
      const navigate = vi.fn();
      const state = { serviceMapReturn: { path: next, dependencyResources } };
      const { result } = renderHook(() => useTraceReturnFocus(detail, navigate, state));
      act(() => result.current(next));
      expect(navigate).toHaveBeenCalledWith(next);
    }
  );
});

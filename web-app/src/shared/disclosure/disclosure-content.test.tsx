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

import { act, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { DisclosureContent } from './disclosure-content';

it('mounts on demand and releases the fields when there is no exit transition', async () => {
  const fields = vi.fn(() => <input aria-label="Filter" />);
  const view = (open: boolean) => <DisclosureContent open={open}>{fields}</DisclosureContent>;
  const { rerender } = render(view(false));
  expect(fields).not.toHaveBeenCalled();
  rerender(view(true));
  expect(screen.getByRole('textbox')).toBeVisible();
  rerender(view(false));
  await waitFor(() => expect(screen.queryByLabelText('Filter')).toBeNull());
});

it('makes closing fields inert and preserves the field when a close is reversed', async () => {
  let finish!: () => void;
  const finished = new Promise<void>(resolve => {
    finish = resolve;
  });
  const view = (open: boolean) => (
    <DisclosureContent open={open} data-testid="panel">
      <input aria-label="Filter" />
    </DisclosureContent>
  );
  const { rerender } = render(view(true));
  const panel = screen.getByTestId('panel');
  const input = screen.getByRole('textbox');
  Object.defineProperty(panel, 'getAnimations', { value: () => [{ finished }] });
  rerender(view(false));
  expect(panel).toHaveAttribute('inert');
  expect(screen.queryByRole('textbox')).toBeNull();
  expect(panel).toContainElement(input);
  rerender(view(true));
  await act(async () => {
    finish();
    await finished;
  });
  expect(screen.getByRole('textbox')).toBe(input);
  expect(panel).not.toHaveAttribute('inert');
  rerender(view(false));
  await act(async () => {
    await finished;
  });
  expect(panel).not.toContainElement(input);
});

it('tracks changing facet results only while their disclosure is open', async () => {
  const disconnect = vi.fn();
  let notify!: () => void;
  class Observer {
    constructor(resize: () => void) {
      notify = resize;
    }
    observe = vi.fn();
    disconnect = disconnect;
  }
  vi.stubGlobal('ResizeObserver', Observer);
  try {
    const view = (open: boolean) => (
      <DisclosureContent open={open} measureContent data-testid="facet">
        Values
      </DisclosureContent>
    );
    const { rerender } = render(view(false));
    const panel = screen.getByTestId('facet');
    let height = 38;
    Object.defineProperty(panel.firstElementChild!, 'offsetHeight', { get: () => height });
    rerender(view(true));
    expect(panel.style.getPropertyValue('--hb-disclosure-height')).toBe('38px');
    const schedule = vi.spyOn(window, 'requestAnimationFrame');
    const cancel = vi.spyOn(window, 'cancelAnimationFrame');
    height = 160;
    notify();
    height = 184;
    notify();
    expect(panel.style.getPropertyValue('--hb-disclosure-height')).toBe('38px');
    expect(schedule).toHaveBeenCalledOnce();
    await waitFor(() => expect(panel.style.getPropertyValue('--hb-disclosure-height')).toBe('184px'));
    height = 200;
    notify();
    const pending = schedule.mock.results.at(-1)?.value;
    rerender(view(false));
    expect(cancel).toHaveBeenCalledWith(pending);
    expect(panel.style.getPropertyValue('--hb-disclosure-height')).toBe('184px');
    expect(disconnect).toHaveBeenCalledOnce();
    await waitFor(() => expect(panel.firstElementChild).toBeEmptyDOMElement());
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

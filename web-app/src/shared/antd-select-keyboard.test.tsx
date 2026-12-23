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

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Select } from 'antd';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const options = [
  { value: 'native', label: 'Native' },
  { value: 'unavailable', label: 'Unavailable', disabled: true },
  { value: 'combined', label: 'Combined' }
];

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function open(initial = 'native') {
  const change = vi.fn();
  render(<Select aria-label="Source" options={options} defaultValue={initial} onChange={change} />);
  const field = screen.getByRole('combobox', { name: 'Source' });
  const press = (key: string, keyCode: number) => fireEvent.keyDown(field, { key, keyCode, which: keyCode });
  const active = () => document.getElementById(field.getAttribute('aria-activedescendant') ?? '')?.textContent;
  press('ArrowDown', 40);
  expect(field).toHaveAttribute('aria-expanded', 'true');
  return { active, change, press };
}

function runDeferredSelection() {
  act(() => {
    vi.advanceTimersByTime(1);
  });
}

it('keeps an explicit keyboard move made before the delayed selection scroll', () => {
  const { active, change, press } = open();
  press('ArrowDown', 40);
  expect(active()).toBe('combined');
  runDeferredSelection();
  expect(active()).toBe('combined');
  press('Enter', 13);
  expect(change).toHaveBeenCalledWith('combined', options[2]);
});

it('still opens on the saved option without a move and restores it after Escape', () => {
  const { active, change, press } = open('combined');
  runDeferredSelection();
  expect(active()).toBe('combined');
  press('ArrowUp', 38);
  expect(active()).toBe('native');
  press('Escape', 27);
  press('ArrowDown', 40);
  runDeferredSelection();
  expect(active()).toBe('combined');
  expect(change).not.toHaveBeenCalled();
});

it.each([true, false])('respects a newer focus target after choosing an option (move focus: %s)', moved => {
  const { change } = open();
  runDeferredSelection();
  const field = screen.getByRole('combobox');
  const next = document.createElement('button');
  document.body.append(next);
  try {
    const choice = screen.getByText('Combined');
    fireEvent.mouseDown(choice);
    fireEvent.click(choice);
    expect(change).toHaveBeenCalledWith('combined', options[2]);
    if (moved) next.focus();
    runDeferredSelection();
    expect(moved ? next : field).toHaveFocus();
    expect(field).toHaveAttribute('aria-expanded', 'false');
  } finally {
    next.remove();
  }
});

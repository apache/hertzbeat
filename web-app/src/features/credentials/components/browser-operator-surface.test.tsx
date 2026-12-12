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
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { BrowserOperatorState } from '../model/browser-session-contract';
import { BrowserOperatorDialog } from './browser-operator-dialog';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);

const frame = { image: 'Zml4dHVyZQ==', width: 1120, height: 720, origin: 'https://example.test' };
function setup() {
  const send = vi.fn<BrowserOperatorState['send']>().mockResolvedValue(true);
  const state: BrowserOperatorState = {
    send,
    frame,
    busy: false,
    ended: false,
    error: undefined,
    refresh: () => Promise.resolve(true),
    complete: () => Promise.resolve(),
    cancel: () => Promise.resolve()
  };
  const view = render(<BrowserOperatorDialog state={state} />);
  return {
    send,
    update: (patch: Partial<BrowserOperatorState>) =>
      view.rerender(<BrowserOperatorDialog state={{ ...state, ...patch }} />)
  };
}
const surface = () => screen.getByLabelText<HTMLInputElement>('sessions.operatorSurface');
const loaded = () => fireEvent.load(screen.getByTestId('operator-frame'));

it('lets the operator click the decoded screenshot and type directly without retaining the text', () => {
  const { send } = setup();
  const input = surface();
  expect(input).toHaveAttribute('type', 'password');
  expect(input).toBeDisabled();
  expect(screen.queryByLabelText('sessions.input')).toBeNull();
  expect(screen.queryByRole('button', { name: 'sessions.send' })).toBeNull();
  loaded();
  vi.spyOn(input, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 560, 360));
  fireEvent.click(input, { clientX: 150, clientY: 110 });
  fireEvent.input(input, { target: { value: 'sample' } });
  expect(send.mock.calls).toEqual([[{ type: 'click', x: 280, y: 180 }], [{ type: 'text', text: 'sample' }]]);
  expect(input).toHaveValue('');
});

it('captures supported keys only after activation and releases Tab to the dialog after Escape', () => {
  const { send } = setup();
  loaded();
  const input = surface();
  expect(fireEvent.keyDown(input, { key: 'Tab' })).toBe(true);
  fireEvent.keyDown(input, { key: 'Enter' });
  for (const props of [
    { key: 'Home' },
    { key: 'End' },
    { key: 'c', ctrlKey: true },
    { key: 'Tab', altKey: true },
    { key: 'Enter', keyCode: 229 }
  ]) {
    expect(fireEvent.keyDown(input, props)).toBe(true);
  }
  for (const key of ['Tab', 'Enter', 'Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'])
    expect(fireEvent.keyDown(input, { key })).toBe(false);
  fireEvent.keyDown(input, { key: 'a', metaKey: true });
  fireEvent.keyDown(input, { key: 'Tab', shiftKey: true });
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(fireEvent.keyDown(input, { key: 'Tab' })).toBe(true);
  expect(send.mock.calls.map(([value]) => value.key)).toEqual([
    'Tab',
    'Enter',
    'Backspace',
    'Delete',
    'ArrowLeft',
    'ArrowRight',
    'ArrowUp',
    'ArrowDown',
    'ControlOrMeta+A',
    'Shift+Tab',
    'Escape'
  ]);
});

it('normalizes wheel units only while active and leaves browser zoom and horizontal scrolling alone', () => {
  const { send } = setup();
  loaded();
  const input = surface();
  fireEvent.wheel(input, { deltaY: 16 });
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(fireEvent.wheel(input, { deltaY: 1, ctrlKey: true })).toBe(true);
  expect(fireEvent.wheel(input, { deltaX: 8 })).toBe(true);
  expect(fireEvent.wheel(input, { deltaMode: 1, deltaY: -2 })).toBe(false);
  fireEvent.wheel(input, { deltaMode: 2, deltaY: 4 });
  expect(send.mock.calls).toEqual([[{ type: 'scroll', delta: -32 }], [{ type: 'scroll', delta: 1440 }]]);
});

it('clears composed and pasted input, and disarms on unconfirmed delivery without retry', async () => {
  const { send } = setup();
  loaded();
  const input = surface();
  fireEvent.keyDown(input, { key: 'Enter' });
  fireEvent.input(input, { isComposing: true, target: { value: 'compose' } });
  expect(send).not.toHaveBeenCalled();
  fireEvent.compositionEnd(input);
  expect(input).toHaveValue('');
  const paste = (text: string) => fireEvent.paste(input, { clipboardData: { getData: () => text } });
  send.mockResolvedValueOnce(false);
  paste('pasted');
  await screen.findByText('sessions.operatorInputUnconfirmed');
  expect(input).toHaveAttribute('readonly');
  paste('ignored');
  expect(send.mock.calls).toEqual([[{ type: 'text', text: 'compose' }], [{ type: 'text', text: 'pasted' }]]);
  fireEvent.keyDown(input, { key: 'Enter' });
  paste('x'.repeat(2049));
  expect(input).toHaveAttribute('readonly');
  expect(send).toHaveBeenCalledTimes(2);
});

it('keeps focus across ordinary polls and clears uncommitted input when origin or lifetime changes', () => {
  const { send, update } = setup();
  loaded();
  const first = surface();
  first.focus();
  fireEvent.keyDown(first, { key: 'Enter' });
  update({ frame: { ...frame, image: 'cG9sbA==' } });
  expect(surface()).toBe(first);
  expect(first).toHaveFocus();
  expect(first).not.toHaveAttribute('readonly');
  fireEvent.input(first, { isComposing: true, target: { value: 'unfinished' } });
  update({ frame: { ...frame, origin: 'https://other.test' } });
  expect(first).toHaveValue('');
  expect(surface()).toBeDisabled();
  loaded();
  expect(surface()).toHaveAttribute('readonly');
  update({ busy: true });
  loaded();
  expect(surface()).toBeDisabled();
  update({ frame: {} });
  expect(screen.queryByLabelText('sessions.operatorSurface')).toBeNull();
  update({ ended: true });
  expect(screen.queryByLabelText('sessions.operatorSurface')).toBeNull();
  expect(send).not.toHaveBeenCalled();
});

it('requires a decodable frame and in-bounds click before dispatch', async () => {
  const { send } = setup();
  const input = surface();
  fireEvent.click(input);
  loaded();
  vi.spyOn(input, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 560, 360));
  fireEvent.click(input, { clientX: 570, clientY: 10 });
  fireEvent.input(input, { target: { value: 'inactive' } });
  fireEvent.error(screen.getByTestId('operator-frame'));
  expect(input).toBeDisabled();
  expect(input).toHaveValue('');
  await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('sessions.errors.OPERATOR_UNAVAILABLE'));
  expect(send).not.toHaveBeenCalled();
});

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
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { RecordingPageFrame, RecordingPageSend } from '../model/recording-page-protocol';
import { RecordingPageSurface } from './recording-page-surface';

afterEach(cleanup);
const frame: RecordingPageFrame = {
  id: 'first',
  leaseId: '44444444-4444-4444-8444-444444444444',
  width: 800,
  height: 600,
  image: 'eA==',
  sequence: 1,
  interactive: true
};
const field = () => screen.getByRole<HTMLTextAreaElement>('textbox');
const decoded = () => fireEvent.load(screen.getByRole('img'));

function setup() {
  const send = vi.fn<RecordingPageSend>();
  const draw = (frame: RecordingPageFrame, disabled = false) => (
    <RecordingPageSurface frame={frame} send={send} disabled={disabled} />
  );
  const { rerender } = render(draw(frame));
  decoded();
  field().focus();
  return { send, update: (next: RecordingPageFrame, disabled = false) => rerender(draw(next, disabled)) };
}

it('keeps keyboard focus for the next decoded frame and drops input during the image change', () => {
  const { send, update } = setup();
  fireEvent.input(field(), { target: { value: 'a' } });
  const next = { ...frame, id: 'next', sequence: 2 };
  update(next);
  expect(field()).toHaveFocus();
  expect(field()).toHaveProperty('readOnly', true);
  fireEvent.input(field(), { target: { value: 'gap' } });
  fireEvent.keyDown(field(), { key: 'Enter' });
  expect(field()).toHaveValue('');
  decoded();
  expect(field()).toHaveFocus();
  fireEvent.input(field(), { target: { value: 'b' } });
  expect(send.mock.calls).toEqual([
    [frame, [{ type: 'text', text: 'a' }]],
    [next, [{ type: 'text', text: 'b' }]]
  ]);
});

it('discards an unfinished composition on frame change and releases focus on a new lease', () => {
  const { send, update } = setup();
  const composing = field();
  fireEvent.compositionStart(composing);
  fireEvent.input(composing, { isComposing: true, target: { value: 'unfinished' } });
  update({ ...frame, id: 'replacement' });
  decoded();
  fireEvent.compositionEnd(composing);
  expect(composing).toHaveValue('');
  expect(field()).not.toHaveFocus();
  field().focus();
  const renewed = { ...frame, leaseId: '55555555-5555-4555-8555-555555555555' };
  update(renewed);
  decoded();
  expect(field()).not.toHaveFocus();
  update(renewed, true);
  expect(field()).toBeDisabled();
  fireEvent.keyDown(field(), { key: 'Enter' });
  expect(send).not.toHaveBeenCalled();
});

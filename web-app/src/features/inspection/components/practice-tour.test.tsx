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
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Form, Input } from 'antd';
import { afterEach, expect, it, vi } from 'vitest';
import { PracticeTour } from './practice-tour';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);

it('keeps the native Tour anchored when its scrollable recording rail moves independently of the window', async () => {
  const press = vi.fn();
  const row = (ready: boolean) => (
    <section data-recording-workspace>
      <button data-practice-action="save-account" onClick={press}>
        Save and use
      </button>
      {ready && (
        <PracticeTour phase={0} step="save-account" description="Save the practice account" placement="bottom" />
      )}
    </section>
  );
  const view = render(row(false));
  const button = screen.getByRole('button', { name: 'Save and use' });
  const bounds = vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(new DOMRect(140, 432, 90, 32));
  const top = () => document.querySelector<HTMLElement>('.ant-tour-target-placeholder')?.style.top;
  await act(async () => {
    view.rerender(row(true));
    await import('antd/es/tour/index.js');
  });
  await waitFor(() => expect(top()).toBe('426px'));
  const instruction = screen.getByText('Save the practice account');
  expect(getComputedStyle(instruction).pointerEvents).toBe('auto');
  fireEvent.click(instruction);
  expect(press).not.toHaveBeenCalled();
  bounds.mockReturnValue(new DOMRect(140, 392, 90, 32));
  fireEvent.scroll(button.parentElement!);
  await waitFor(() => expect(top()).toBe('386px'));
  expect(screen.getByText('Save the practice account').id).toBe(instruction.id);
  expect(press).not.toHaveBeenCalled();
  fireEvent.click(button);
  expect(press).toHaveBeenCalledOnce();
});

it('follows Fill when the saved account label arrives ahead of the same button', async () => {
  const fill = vi.fn();
  const rail = (showTour: boolean, named: boolean) => (
    <section data-recording-workspace>
      <strong>Sign in</strong>
      {named && <p>Saved practice account · A long practice operator name</p>}
      {showTour && <PracticeTour phase={0} step="fill" description="Fill the sign-in fields" placement="bottom" />}
      <button data-practice-action="fill" onClick={fill}>
        Fill website
      </button>
    </section>
  );
  const view = render(rail(false, false));
  const target = screen.getByRole('button', { name: 'Fill website' });
  vi.spyOn(target, 'getBoundingClientRect').mockImplementation(() =>
    target.parentElement?.querySelector('p') ? new DOMRect(128, 205, 186, 32) : new DOMRect(190, 161, 186, 32)
  );
  await act(async () => {
    view.rerender(rail(true, false));
    await import('antd/es/tour/index.js');
  });
  const placeholder = () => document.querySelector<HTMLElement>('.ant-tour-target-placeholder');
  await waitFor(() => expect(placeholder()?.style.top).toBe('155px'));
  await act(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
  view.rerender(rail(true, true));
  await waitFor(() => expect(placeholder()?.style.top).toBe('199px'));
  expect(placeholder()?.style.left).toBe('122px');
  expect(screen.getByRole('button', { name: 'Fill website' })).toBe(target);
  expect(fill).not.toHaveBeenCalled();
});

it('releases Escape and preserves current form help when scrolling the instruction out of view', async () => {
  const escape = vi.fn();
  const form = (showTour: boolean) => (
    <Form
      name="practice"
      onKeyDown={event => {
        if (event.key === 'Escape') escape();
      }}
    >
      <Form.Item
        name="username"
        label="Website username"
        extra="Example"
        rules={[{ pattern: /^example$/, message: 'Check the example' }]}
      >
        <Input data-practice-field="username" />
      </Form.Item>
      {showTour && <PracticeTour phase={0} step="username" description="Enter the practice username" />}
    </Form>
  );
  const view = render(form(false));
  const field = screen.getByRole('textbox', { name: 'Website username' });
  const bounds = vi.spyOn(field, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 160, 180, 32));
  await act(async () => {
    view.rerender(form(true));
    await import('antd/es/tour/index.js');
  });
  const id = (await screen.findByText('Enter the practice username')).id;
  expect(field).toHaveAccessibleDescription('Example Enter the practice username');
  fireEvent.change(field, { target: { value: 'incomplete' } });
  await waitFor(() =>
    expect(field).toHaveAccessibleDescription('Check the example Example Enter the practice username')
  );
  bounds.mockReturnValue(new DOMRect(100, -100, 180, 32));
  fireEvent.scroll(field.parentElement!);
  await waitFor(() => expect(document.querySelector('[data-practice-tour]')).toBeNull());
  fireEvent.keyDown(field, { key: 'Escape' });
  expect(escape).toHaveBeenCalledOnce();
  expect(field).toHaveAccessibleDescription('Check the example Example');
  expect(field.getAttribute('aria-describedby')?.split(' ')).not.toContain(id);
  expect(field).not.toHaveAttribute('data-practice-tour-active');
  bounds.mockReturnValue(new DOMRect(100, 160, 180, 32));
  fireEvent.scroll(field.parentElement!);
  const reopened = await screen.findByText('Enter the practice username');
  expect(reopened.id).toBe(id);
  expect(field).toHaveAccessibleDescription('Check the example Example Enter the practice username');
});

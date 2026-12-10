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
import type { RecordedStep } from '../model/browser-actions';
import { RecordingStepFields } from './recording-step-fields';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);
const locator = { kind: 'testId', name: 'Control', frames: [{ kind: 'id', name: 'embedded' }] };

it('edits a select value and a frame name while retaining the complete locator', () => {
  const step = { type: 'select', target: 'Control', locator, value: 'second' } as unknown as RecordedStep;
  const change = vi.fn();
  render(<RecordingStepFields step={step} disabled={false} change={change} />);
  fireEvent.change(screen.getByRole('textbox', { name: 'inspection.recorder.fields.selectValue' }), {
    target: { value: 'third' }
  });
  expect(change).toHaveBeenLastCalledWith({ ...step, value: 'third' });
  fireEvent.change(screen.getByDisplayValue('embedded'), { target: { value: 'payment' } });
  expect(change).toHaveBeenLastCalledWith({
    ...step,
    locator: { ...locator, frames: [{ kind: 'id', name: 'payment' }] }
  });
});

it.each([
  [{ type: 'check', target: 'Control', locator, checked: false }, 'checkbox', 'checked', true],
  [{ type: 'scroll', target: 'Control', locator, x: 0, y: 100 }, 'spinbutton', 'y', 250],
  [{ type: 'drag', target: 'Control', locator, dx: -5, dy: 10 }, 'spinbutton', 'dx', -25]
])('edits action-specific control values without losing the recorded fields', (raw, role, field, value) => {
  const change = vi.fn();
  render(<RecordingStepFields step={raw as unknown as RecordedStep} disabled={false} change={change} />);
  const input = screen.getByRole(role, { name: `inspection.recorder.fields.${field}` });
  if (role === 'checkbox') fireEvent.click(input);
  else fireEvent.change(input, { target: { value } });
  expect(change).toHaveBeenLastCalledWith({ ...raw, [field]: value });
});

it('edits a drop destination and its frame independently from the source locator', () => {
  const destination = { kind: 'id', name: 'Drop zone', frames: [{ kind: 'title', name: 'Checkout' }] };
  const step = { type: 'dragdrop', target: 'Control', locator, destination } as unknown as RecordedStep;
  const change = vi.fn();
  render(<RecordingStepFields step={step} disabled={false} change={change} />);
  fireEvent.change(screen.getByRole('textbox', { name: 'inspection.recorder.fields.destination' }), {
    target: { value: 'Cart' }
  });
  expect(change).toHaveBeenLastCalledWith({ ...step, destination: { ...destination, name: 'Cart' } });
  fireEvent.change(screen.getByDisplayValue('Checkout'), { target: { value: 'Payment' } });
  expect(change).toHaveBeenLastCalledWith({
    ...step,
    destination: { ...destination, frames: [{ kind: 'title', name: 'Payment' }] }
  });
});

it('clears ordinary values when changing their target to a private field', () => {
  const step: RecordedStep = {
    type: 'input',
    target: 'Control',
    locator: { kind: 'label', name: 'Control' },
    value: 'ordinary'
  };
  const change = vi.fn();
  render(<RecordingStepFields step={step} disabled={false} change={change} />);
  fireEvent.change(screen.getByRole('textbox', { name: 'inspection.operationTarget' }), {
    target: { value: 'Account' }
  });
  expect(change).toHaveBeenCalledWith({
    ...step,
    target: 'Account',
    value: '',
    locator: { kind: 'label', name: 'Account' }
  });
});

it('keeps key navigation visible and page locators immutable while controls are disabled', () => {
  const step = {
    type: 'key',
    target: 'Page',
    locator: { kind: 'page', name: 'Page' },
    key: 'Enter',
    navigation: '/next'
  } as RecordedStep;
  render(<RecordingStepFields step={step} disabled change={vi.fn()} />);
  expect(screen.getByRole('textbox', { name: 'inspection.operationTarget' })).toBeDisabled();
  expect(screen.getByRole('textbox', { name: 'inspection.recorder.fields.key' })).toHaveValue('Enter');
  expect(screen.getByRole('textbox', { name: 'inspection.operationNavigation' })).toBeDisabled();
});

it('shows site provenance without turning it into an editable URL or dropping it on edits', () => {
  const step: RecordedStep = {
    type: 'tap',
    target: 'Next',
    locator: { kind: 'role', role: 'link', name: 'Next' },
    sourceOrigin: 'https://example.org',
    navigation: '/next',
    navigationOrigin: 'https://example.net'
  };
  const change = vi.fn();
  render(<RecordingStepFields step={step} disabled={false} change={change} />);
  expect(screen.getByText('inspection.recorder.sourceOrigin')).toBeVisible();
  expect(screen.getByText('inspection.recorder.navigationOrigin')).toBeVisible();
  expect(screen.queryByDisplayValue(step.sourceOrigin!)).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole('textbox', { name: 'inspection.operationNavigation' }), {
    target: { value: '/other' }
  });
  expect(change).toHaveBeenCalledWith({ ...step, navigation: '/other' });
});

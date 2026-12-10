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
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { BrowserWorkspaceDrawer } from './browser-workspace-drawer';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));
afterEach(cleanup);
it('shows the executor frame during login and clears transient input before dispatch', () => {
  const perform = vi.fn(() => new Promise<undefined>(() => {}));
  const state = {
    scopes: ['scope'],
    scope: 'scope',
    select: vi.fn(),
    held: true,
    busy: false,
    error: '',
    continuity: 0,
    perform,
    authentication: {
      state: 'input' as const,
      fields: [
        { id: 'a'.repeat(36), kind: 'code' as const },
        { id: 'b'.repeat(36), kind: 'account' as const },
        { id: 'c'.repeat(36), kind: 'password' as const }
      ],
      canSubmit: true
    },
    frame: { id: 'old', image: 'eA==', width: 100, height: 100, buttons: [] }
  };
  render(<BrowserWorkspaceDrawer state={state} close={vi.fn()} />);
  const codeInput = screen.getByLabelText<HTMLInputElement>('inspection.browser.auth.code');
  expect(codeInput).toHaveAttribute('type', 'password');
  expect(screen.getByLabelText('inspection.browser.auth.account')).toHaveAttribute('type', 'text');
  expect(screen.getByLabelText('inspection.browser.auth.password')).toHaveAttribute('type', 'password');

  const value = 'fixture-code';
  fireEvent.change(codeInput, { target: { value } });
  fireEvent.click(within(codeInput.form!).getByRole('button', { name: 'inspection.browser.auth.send' }));
  expect(codeInput).toHaveValue('');
  expect(perform).toHaveBeenCalledWith('authInput', 'a'.repeat(36), value);
  expect(screen.getByRole('img', { name: 'inspection.browser.snapshot' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'inspection.browser.refresh' })).toBeEnabled();
});

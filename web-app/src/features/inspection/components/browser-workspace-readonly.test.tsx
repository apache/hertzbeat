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
import { BrowserWorkspaceDrawer } from './browser-workspace-drawer';
import type { BrowserWorkspaceView } from '../model/browser-workspace';
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));
afterEach(cleanup);
it('leaves approvals and scope visible but never offers ownership or input in read-only mode', () => {
  const perform = vi.fn();
  const close = vi.fn();
  const state = {
    scopes: ['main'],
    scope: 'main',
    held: true,
    busy: false,
    error: '',
    perform,
    select: vi.fn(),
    frame: {
      id: 'frame',
      width: 100,
      height: 100,
      image: '',
      buttons: [{ target: 'test-target', x: 0, y: 0, width: 10, height: 10 }]
    }
  } as unknown as BrowserWorkspaceView;
  const { unmount } = render(
    <BrowserWorkspaceDrawer state={state} readOnly close={close} approvals={<div>pending-approval</div>} />
  );
  expect(screen.getByText('pending-approval')).toBeVisible();
  expect(screen.getByRole('combobox')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'inspection.browser.take' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'inspection.browser.release' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'test-target' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(close).toHaveBeenCalledOnce();
  unmount();
  expect(perform).not.toHaveBeenCalled();
});
it('keeps existing interactive ownership controls by default', () => {
  const perform = vi.fn();
  const state = {
    scopes: ['main'],
    scope: 'main',
    held: false,
    busy: false,
    error: '',
    perform,
    select: vi.fn()
  } as unknown as BrowserWorkspaceView;
  render(<BrowserWorkspaceDrawer state={state} close={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: 'inspection.browser.take' }));
  expect(perform).toHaveBeenCalledWith('take');
});

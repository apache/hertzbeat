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
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));
afterEach(cleanup);
it('sends ordinary input through a bound executor control and clears its panel value', () => {
  const perform = vi.fn(() => Promise.resolve({}));
  const target = '11111111-1111-4111-8111-111111111111';
  render(
    <BrowserWorkspaceDrawer
      close={vi.fn()}
      state={{
        scopes: ['scope'],
        scope: 'scope',
        select: vi.fn(),
        held: true,
        busy: false,
        error: '',
        continuity: 0,
        perform,
        frame: {
          id: 'frame',
          image: 'eA==',
          width: 100,
          height: 100,
          buttons: [],
          inputs: [{ target, label: 'Search' }]
        }
      }}
    />
  );
  expect(screen.getByText('inspection.recorder.capability.title')).toBeVisible();
  expect(screen.getByText('inspection.recorder.capability.description')).toBeVisible();
  const input = screen.getByLabelText('inspection.browser.input.value');
  fireEvent.change(input, { target: { value: 'ordinary query' } });
  fireEvent.click(screen.getByRole('button', { name: 'inspection.browser.input.send' }));
  expect(input).toHaveValue('');
  expect(perform).toHaveBeenCalledWith('input', target, 'ordinary query');
});

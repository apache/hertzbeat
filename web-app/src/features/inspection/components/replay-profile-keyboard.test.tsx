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
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ReplayProfileControl } from './replay-profile-control';
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, opts?: { origin?: string }) => key + (opts?.origin ?? '') })
}));
it('opens replay mode with keyboard and requires explicit modal acceptance before change', async () => {
  const change = vi.fn();
  const view = render(
    <ReplayProfileControl
      disabled
      origin="https://www.iana.org"
      change={change}
      steps={[{ type: 'scroll', target: 'Page' }]}
    />
  );
  expect(screen.getByRole('combobox')).toBeDisabled();
  view.rerender(
    <ReplayProfileControl origin="https://www.iana.org" change={change} steps={[{ type: 'scroll', target: 'Page' }]} />
  );
  const combo = screen.getByRole('combobox');
  combo.focus();
  fireEvent.keyDown(combo, { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40, which: 40 });
  await waitFor(() => expect(combo).toHaveAttribute('aria-expanded', 'true'));
  fireEvent.keyDown(combo, { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40, which: 40 });
  fireEvent.keyDown(combo, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13 });
  await screen.findByRole('dialog', { name: 'inspection.replayProfile.authorized' });
  expect(screen.getByText('inspection.replayProfile.targethttps://www.iana.org')).toBeInTheDocument();
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.replayProfile.accept' }));
  expect(change).toHaveBeenCalledExactlyOnceWith('authorized-site-v1');
});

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
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ReplayProfileControl } from './replay-profile-control';
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, opts?: { origin?: string }) => (opts?.origin ? key + opts.origin : key) })
}));
it('requires one explicit preview acceptance, never enables on rendering', () => {
  const change = vi.fn();
  render(
    <ReplayProfileControl
      origin="https://example.org"
      change={change}
      steps={[{ type: 'input', target: 'Search', value: 'ordinary sample' }]}
    />
  );
  expect(change).not.toHaveBeenCalled();
  fireEvent.mouseDown(screen.getByRole('combobox'));
  fireEvent.click(screen.getAllByText('inspection.replayProfile.authorized').at(-1)!);
  expect(screen.getByText(/ordinary sample/)).toBeTruthy();
  expect(screen.getByText('inspection.replayProfile.risk')).toBeTruthy();
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.replayProfile.accept' }));
  expect(change).toHaveBeenCalledExactlyOnceWith('authorized-site-v1');
});

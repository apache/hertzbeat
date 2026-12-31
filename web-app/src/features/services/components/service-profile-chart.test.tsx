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

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ServiceProfileChart } from './service-profile-chart';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en-US' } })
}));
afterEach(cleanup);

const graph = {
  total: 100,
  frames: [
    { name: 'main', start: 0, total: 100, self: 55, depth: 0 },
    { name: 'regexp.Compile', start: 0, total: 10, self: 10, depth: 1 },
    { name: 'regexp.Compile', start: 10, total: 35, self: 35, depth: 1 }
  ]
};

it('focuses the largest occurrence of the implicated symbol in the native stack', () => {
  render(<ServiceProfileChart graph={graph} unit="nanoseconds" focusFrame="regexp.Compile" />);
  const matches = screen.getAllByRole('button', { name: 'regexp.Compile' });
  expect(matches[1]).toHaveFocus();
  expect(matches[1]).toHaveAttribute('aria-pressed', 'true');
});

it('reports an unavailable symbol when a refreshed profile no longer contains it', () => {
  render(<ServiceProfileChart graph={graph} unit="nanoseconds" focusFrame="missing.symbol" />);
  expect(screen.getByRole('status')).toHaveTextContent('services.profileInsights.missingFrame');
  expect(screen.getByRole('button', { name: 'main' })).not.toHaveFocus();
});

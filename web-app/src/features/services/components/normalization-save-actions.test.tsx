/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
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
import { NormalizationSaveActions } from './normalization-save-actions';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);

const props = {
  saved: false,
  busy: true,
  blocked: false,
  failure: undefined,
  conflicted: false,
  reload: vi.fn(),
  close: vi.fn(),
  save: vi.fn()
};

it('keeps the keyboard in the drawer after the save button becomes disabled', () => {
  const view = render(<NormalizationSaveActions {...props} />);
  view.rerender(<NormalizationSaveActions {...props} saved blocked busy={false} />);
  expect(screen.getByRole('status')).toHaveFocus();
});

it('does not move focus when the operator has already moved to a different control', () => {
  const input = document.createElement('input');
  document.body.append(input);
  try {
    input.focus();
    render(<NormalizationSaveActions {...props} busy={false} failure="conflict" conflicted />);
    expect(input).toHaveFocus();
    expect(screen.getByRole('alert')).toHaveTextContent('otlpNormalization.conflict');
  } finally {
    input.remove();
  }
});

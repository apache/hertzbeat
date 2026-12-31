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

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { FederatedLogSearchFields } from './federated-log-search';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);

it('keeps the search action accessible while the provider is reading and after it responds', () => {
  const props = { sources: ['east'], reset: vi.fn(), submit: vi.fn() };
  const { rerender } = render(<FederatedLogSearchFields {...props} busy={false} />);
  const search = () => screen.getByRole('button', { name: 'logFederation.search' });
  expect(search()).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: 'east' }));
  expect(search()).toBeEnabled();
  search().focus();
  rerender(<FederatedLogSearchFields {...props} busy />);
  expect(search()).toHaveAttribute('aria-busy', 'true');
  expect(search()).toHaveFocus();
  expect(search()).toHaveAttribute('aria-disabled', 'true');
  fireEvent.click(search());
  expect(props.submit).not.toHaveBeenCalled();
  rerender(<FederatedLogSearchFields {...props} busy={false} />);
  fireEvent.click(search());
  expect(props.submit).toHaveBeenCalledWith({ ids: ['east'], service: '', status: '' });
});

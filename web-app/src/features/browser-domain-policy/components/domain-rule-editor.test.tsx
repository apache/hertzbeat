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
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { DomainRuleEditor } from './domain-rule-editor';
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(cleanup);

it('submits only the editable rule fields and keeps the existing origin fixed', async () => {
  const save = vi.fn().mockResolvedValue(undefined);
  render(
    <DomainRuleEditor
      value={{ origin: 'https://identity.example:443', decision: 'DENY', revision: 8, existing: true }}
      busy={false}
      error={undefined}
      close={vi.fn()}
      save={save}
    />
  );
  expect(screen.getByRole('textbox', { name: 'browserDomain.origin' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'common.save' }));
  await waitFor(() =>
    expect(save).toHaveBeenCalledExactlyOnceWith({ origin: 'https://identity.example:443', decision: 'DENY' })
  );
});
it('does not submit a callback URL or query in place of an origin', async () => {
  const save = vi.fn();
  render(
    <DomainRuleEditor
      value={{ origin: '', decision: 'ALLOW', revision: 0, existing: false }}
      busy={false}
      error={undefined}
      close={vi.fn()}
      save={save}
    />
  );
  fireEvent.change(screen.getByRole('textbox', { name: 'browserDomain.origin' }), {
    target: { value: 'https://identity.example/callback?code=synthetic' }
  });
  fireEvent.click(screen.getByRole('button', { name: 'common.save' }));
  await waitFor(() => expect(screen.getByText('browserDomain.errors.invalid')).toBeInTheDocument());
  expect(save).not.toHaveBeenCalled();
});
it('requires closing a conflicted editor before another save', () => {
  render(
    <DomainRuleEditor
      value={{ origin: 'https://identity.example:443', decision: 'ALLOW', revision: 1, existing: true }}
      busy={false}
      error={{ kind: 'conflict', code: 'BROWSER_DOMAIN_POLICY_CONFLICT' }}
      close={vi.fn()}
      save={vi.fn()}
    />
  );
  expect(screen.getByRole('button', { name: 'common.save' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'common.cancel' })).toBeEnabled();
  expect(screen.getByText('browserDomain.rules.editConflict')).toBeInTheDocument();
});

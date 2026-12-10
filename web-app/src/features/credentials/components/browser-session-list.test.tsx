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
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ConfigProvider } from 'antd';
import enUS from 'antd/locale/en_US';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { i18n, initializeI18n, loadLocale } from '@/core/i18n/i18n';
import type { BrowserSession } from '../model/browser-session-contract';
import { BrowserSessionList } from './browser-session-list';

const session: BrowserSession = {
  id: 'first',
  name: 'Public form profile',
  targetOrigin: 'https://www.selenium.dev:443',
  loginUrl: 'https://www.selenium.dev/selenium/web/web-form.html',
  readyText: 'private ready text',
  authOrigins: [],
  credentialRef: 'private credential reference',
  retentionMinutes: 30,
  generation: 1,
  status: 'READY',
  checkedAt: Date.UTC(2021, 0, 2, 12),
  validUntil: Date.UTC(2021, 0, 2, 12, 30),
  issueSequence: 0
};

beforeAll(async () => {
  await initializeI18n();
  await loadLocale('en-US');
});
afterEach(cleanup);

function catalog(items: BrowserSession[], busy = false) {
  const open = vi.fn().mockResolvedValue(undefined);
  const revoke = vi.fn().mockResolvedValue(undefined);
  render(
    <I18nextProvider i18n={i18n}>
      <ConfigProvider locale={enUS} theme={{ token: { motion: false } }}>
        <BrowserSessionList items={items} loading={false} busy={busy} open={open} revoke={revoke} />
      </ConfigProvider>
    </I18nextProvider>
  );
  return { open, revoke };
}

it('exposes each profile with its complete origin, status, labeled dates and outlined actions', () => {
  catalog([session]);
  const row = screen.getByRole('listitem', { name: session.name });
  const profile = within(row);
  expect(profile.getByRole('heading', { name: session.name })).toBeVisible();
  expect(profile.getByText(session.targetOrigin, { exact: true })).toBeVisible();
  expect(profile.getByText(i18n.t('sessions.status.EXPIRED'))).toBeVisible();
  for (const [label, timestamp] of [
    [i18n.t('sessions.checked'), session.checkedAt!],
    [i18n.t('sessions.until'), session.validUntil!]
  ] as const) {
    const term = profile.getByText(label, { selector: 'dt' });
    const time = term.nextElementSibling?.querySelector('time');
    expect(time).toHaveAttribute('datetime', new Date(timestamp).toISOString());
    expect(time).toHaveTextContent(
      new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(timestamp)
    );
  }
  const actions = within(profile.getByRole('group', { name: i18n.t('common.actions') }));
  for (const name of [i18n.t('sessions.renew'), i18n.t('credentials.revoke')]) {
    expect(actions.getByRole('button', { name })).toHaveClass('ant-btn-default');
  }
  expect(row).not.toHaveTextContent(session.readyText);
  expect(row).not.toHaveTextContent(session.credentialRef);
});

it('renews the chosen profile and revokes only after its confirmation', async () => {
  const other = {
    ...session,
    id: 'second',
    name: 'Another profile',
    status: 'NEEDS_LOGIN' as const,
    checkedAt: null,
    validUntil: null
  };
  const { open, revoke } = catalog([session, other]);
  const profile = within(screen.getByRole('listitem', { name: other.name }));
  expect(profile.getAllByText('—')).toHaveLength(2);
  const renew = profile.getByRole('button', { name: i18n.t('sessions.renew') });
  const remove = profile.getByRole('button', { name: i18n.t('credentials.revoke') });
  fireEvent.click(renew);
  expect(open).toHaveBeenCalledExactlyOnceWith(other.id);
  fireEvent.click(remove);
  await waitFor(() => expect(screen.getByText(i18n.t('sessions.revokeConfirm'))).toBeVisible());
  expect(revoke).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(revoke).not.toHaveBeenCalled();
  fireEvent.click(remove);
  fireEvent.click(await screen.findByRole('button', { name: 'OK' }));
  expect(revoke).toHaveBeenCalledExactlyOnceWith(other.id);
});

it.each([
  ['REVOKED', false],
  ['READY', true]
] as const)('keeps both actions disabled for %s with busy=%s', (status, busy) => {
  catalog([{ ...session, status }], busy);
  expect(screen.getByRole('button', { name: i18n.t('sessions.renew') })).toBeDisabled();
  expect(screen.getByRole('button', { name: i18n.t('credentials.revoke') })).toBeDisabled();
});

it('uses the existing empty state', () => {
  catalog([]);
  expect(screen.getByText(i18n.t('sessions.empty'))).toBeVisible();
});

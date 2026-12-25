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

import { describe, expect, it } from 'vitest';

import {
  noticeReceiverDraftFromDetail,
  secretToReenter,
  selectNoticeReceiverType,
  setNoticeReceiverSecretCleared,
  updateNoticeReceiverDraft,
  validateNoticeReceiverDraft,
  type NoticeReceiver,
  type NoticeReceiverDraft
} from './notice-receiver-model';

function saved(receiver: Pick<NoticeReceiver, 'type' | 'options' | 'configuredSecrets'>) {
  return noticeReceiverDraftFromDetail({ id: 7, name: 'Pager', typeKey: 'saved', ...receiver });
}

const webhook = () =>
  saved({ type: 2, options: { hookAuthType: 'Bearer' }, configuredSecrets: ['hookUrl', 'hookAuthToken'] });
const telegram = () =>
  saved({ type: 7, options: { tgUserId: 'chat', tgMessageThreadId: '1' }, configuredSecrets: ['tgBotToken'] });
const discord = () =>
  saved({ type: 9, options: { discordChannelId: 'channel' }, configuredSecrets: ['discordBotToken'] });
const ntfy = () =>
  saved({
    type: 15,
    options: { ntfyServerUrl: 'https://ntfy.example.test', ntfyTopic: 'alerts' },
    configuredSecrets: ['ntfyToken']
  });
const bark = () =>
  saved({ type: 18, options: { barkServerUrl: 'https://bark.example.test' }, configuredSecrets: ['barkDeviceKey'] });

describe('saved receiver credentials and their destination', () => {
  it.each<
    [
      string,
      () => NoticeReceiverDraft,
      Partial<NoticeReceiverDraft>,
      'hookAuthToken' | 'tgBotToken' | 'discordBotToken' | 'ntfyToken' | 'barkDeviceKey'
    ]
  >([
    ['webhook URL', webhook, { hookUrl: 'https://other.example.test' }, 'hookAuthToken'],
    ['webhook authentication type', webhook, { hookAuthType: 'Basic' }, 'hookAuthToken'],
    ['Telegram chat', telegram, { tgUserId: 'other' }, 'tgBotToken'],
    ['Telegram message thread', telegram, { tgMessageThreadId: '' }, 'tgBotToken'],
    ['Discord channel', discord, { discordChannelId: 'other' }, 'discordBotToken'],
    ['ntfy server URL', ntfy, { ntfyServerUrl: '' }, 'ntfyToken'],
    ['ntfy topic', ntfy, { ntfyTopic: 'other' }, 'ntfyToken'],
    ['Bark server URL', bark, { barkServerUrl: 'https://other.example.test' }, 'barkDeviceKey'],
    ['Bark server URL to the default server', bark, { barkServerUrl: '' }, 'barkDeviceKey']
  ])('asks for the credential again when the %s changes', (_name, receiver, patch, secret) => {
    const original = receiver();
    expect(secretToReenter(original)).toBeNull();
    expect(validateNoticeReceiverDraft(original)).toEqual([]);

    const changed = updateNoticeReceiverDraft(original, patch);
    expect(secretToReenter(changed)).toBe(secret);
    expect(validateNoticeReceiverDraft(changed)).toEqual([secret]);

    expect(validateNoticeReceiverDraft(updateNoticeReceiverDraft(changed, { [secret]: 'new' }))).toEqual([]);
  });

  it('keeps the saved credential when the destination is restored', () => {
    const changed = updateNoticeReceiverDraft(ntfy(), { ntfyTopic: 'other' });
    expect(secretToReenter(updateNoticeReceiverDraft(changed, { ntfyTopic: ' alerts ' }))).toBeNull();
  });

  it('does not ask for a credential that is cleared, unused, or was never saved', () => {
    const changed = updateNoticeReceiverDraft(ntfy(), { ntfyTopic: 'other' });
    expect(secretToReenter(setNoticeReceiverSecretCleared(changed, 'ntfyToken', true))).toBeNull();
    expect(
      secretToReenter(
        updateNoticeReceiverDraft(webhook(), { hookUrl: 'https://other.example.test', hookAuthType: 'None' })
      )
    ).toBeNull();
    const withoutToken = saved({ type: 15, options: { ntfyTopic: 'alerts' }, configuredSecrets: [] });
    expect(secretToReenter(updateNoticeReceiverDraft(withoutToken, { ntfyTopic: 'other' }))).toBeNull();
  });

  it('remembers the saved destination when the type is changed and changed back', () => {
    const email = selectNoticeReceiverType(ntfy(), 1);
    expect(secretToReenter(email)).toBeNull();
    const back = updateNoticeReceiverDraft(selectNoticeReceiverType(email, 15), { ntfyTopic: 'other' });
    expect(validateNoticeReceiverDraft(back)).toEqual(['ntfyToken']);
  });
});

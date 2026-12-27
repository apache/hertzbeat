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

import type { NoticeReceiverOptionKey, NoticeReceiverSecretKey } from './notice-receiver-catalog';
import type { NoticeReceiverDraft } from './notice-receiver-types';

type SecretAvailable = (draft: NoticeReceiverDraft, key: NoticeReceiverSecretKey) => boolean;

export function channelValidationErrors(draft: NoticeReceiverDraft, secretAvailable: SecretAvailable) {
  const replacement = requiredReplacement(draft);
  if (replacement) return [replacement];
  switch (draft.type) {
    case 1:
      return emailErrors(draft);
    case 4:
    case 5:
      return phoneErrors(draft);
    case 2:
      return webhookAuthErrors(draft, secretAvailable);
    case 10:
      return weComRecipientErrors(draft);
    default:
      return [];
  }
}

function emailErrors(draft: NoticeReceiverDraft) {
  return draft.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email) ? ['email'] : [];
}

function phoneErrors(draft: NoticeReceiverDraft) {
  return draft.phone && !/^(1\d{10})(,\s*1\d{10})*$/.test(draft.phone) ? ['phone'] : [];
}

function webhookAuthErrors(draft: NoticeReceiverDraft, secretAvailable: SecretAvailable) {
  return draft.hookAuthType !== 'None' && !secretAvailable(draft, 'hookAuthToken') ? ['hookAuthToken'] : [];
}

function weComRecipientErrors(draft: NoticeReceiverDraft) {
  return [draft.userId, draft.partyId, draft.tagId].some(value => value.trim()) ? [] : ['recipientTarget'];
}

export function requiredReplacement(draft: NoticeReceiverDraft): NoticeReceiverSecretKey | undefined {
  const previous = draft.originalOptions;
  if (!previous) return;
  const changed = (key: NoticeReceiverOptionKey) => String(previous[key] ?? '') !== String(draft[key] ?? '').trim();
  const key = changedDestinationSecret(draft, changed);
  if (key && draft.configuredSecrets.includes(key)) {
    const value = draft[key].trim();
    if (!value || /^\*{6}(.{4})?$/.test(value)) return key;
  }
}

function changedDestinationSecret(
  draft: NoticeReceiverDraft,
  changed: (key: NoticeReceiverOptionKey) => boolean
): NoticeReceiverSecretKey | undefined {
  switch (draft.type) {
    case 2:
      if (draft.hookUrl.trim() || changedWebhookAuth(draft)) return 'hookAuthToken';
      break;
    case 7:
      if (changed('tgUserId') || changed('tgMessageThreadId')) return 'tgBotToken';
      break;
    case 9:
      if (changed('discordChannelId')) return 'discordBotToken';
      break;
    case 15:
      if (changed('ntfyServerUrl') || changed('ntfyTopic')) return 'ntfyToken';
      break;
  }
}

function changedWebhookAuth(draft: NoticeReceiverDraft) {
  const previous = draft.originalOptions?.hookAuthType ?? 'None';
  return (
    previous !== draft.hookAuthType && !(draft.hookAuthType === 'None' && draft.clearSecrets.includes('hookAuthToken'))
  );
}

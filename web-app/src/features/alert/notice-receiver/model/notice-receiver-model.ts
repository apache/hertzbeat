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

import {
  activeNoticeReceiverDefinition,
  noticeReceiverAgentIdMax,
  noticeReceiverLarkReceiveTypes,
  noticeReceiverNameMaxLength,
  noticeReceiverSecretKeys,
  noticeReceiverWebhookAuthTypes,
  type FeiShuReceiveType,
  type NoticeReceiverOptionKey,
  type NoticeReceiverSecretKey,
  type NoticeReceiverType
} from './notice-receiver-catalog';
import type { NoticeReceiver, NoticeReceiverDraft } from './notice-receiver-types';
import { compactTablePageSizes } from '@/shared/pagination';
import { readZeroBasedPage, writeZeroBasedPage } from '@/shared/query-context';

import { channelValidationErrors } from './notice-receiver-channel-validation';
import { savedSecretDestination, secretToReenter } from './notice-receiver-secret-binding';

export * from './notice-receiver-catalog';
export type * from './notice-receiver-types';
export { secretToReenter } from './notice-receiver-secret-binding';

export const noticeReceiverPageSizes = compactTablePageSizes;
export type NoticeReceiverQuery = { name: string; pageIndex: number; pageSize: number };

export function readNoticeReceiverQuery(params: URLSearchParams): NoticeReceiverQuery {
  return {
    name: params.get('name')?.trim() ?? '',
    ...readZeroBasedPage(params, noticeReceiverPageSizes, 8)
  };
}

export function writeNoticeReceiverQuery(query: NoticeReceiverQuery) {
  const params = writeZeroBasedPage(query.pageIndex, query.pageSize);
  if (query.name) params.set('name', query.name);
  return params;
}

export function createNoticeReceiverDraft(): NoticeReceiverDraft {
  return {
    name: '',
    type: 1,
    phone: '',
    email: '',
    hookUrl: '',
    hookAuthType: 'None',
    hookAuthToken: '',
    wechatId: '',
    accessToken: '',
    tgBotToken: '',
    tgUserId: '',
    tgMessageThreadId: '',
    slackWebHookUrl: '',
    discordChannelId: '',
    discordBotToken: '',
    corpId: '',
    agentId: null,
    appSecret: '',
    userId: '',
    partyId: '',
    tagId: '',
    smnAk: '',
    smnSk: '',
    smnProjectId: '',
    smnRegion: '',
    smnTopicUrn: '',
    serverChanToken: '',
    gotifyToken: '',
    appId: '',
    larkReceiveType: 0,
    chatId: '',
    ntfyServerUrl: '',
    ntfyTopic: '',
    ntfyToken: '',
    wpushToken: '',
    wpushChannel: '',
    wpushTopicCode: '',
    teamsWebHookUrl: '',
    configuredSecrets: [],
    clearSecrets: [],
    savedDestination: null
  };
}

function isEmpty(value: unknown) {
  return value == null || (typeof value === 'string' && !value.trim());
}

function hasSecret(draft: NoticeReceiverDraft, key: NoticeReceiverSecretKey) {
  return !isEmpty(draft[key]) || (draft.configuredSecrets.includes(key) && !draft.clearSecrets.includes(key));
}

function requiredFieldErrors(draft: NoticeReceiverDraft) {
  return activeNoticeReceiverDefinition(draft.type)
    .fields.filter(definition => {
      if (!definition.required) return false;
      return definition.secret
        ? !hasSecret(draft, definition.key as NoticeReceiverSecretKey)
        : isEmpty(draft[definition.key]);
    })
    .map(definition => definition.key);
}

const feiShuRecipientKeys: Partial<Record<FeiShuReceiveType, NoticeReceiverOptionKey>> = {
  0: 'userId',
  1: 'chatId',
  2: 'partyId'
};

export function validateNoticeReceiverDraft(draft: NoticeReceiverDraft) {
  const normalizedName = draft.name.trim();
  const invalid: string[] = normalizedName && normalizedName.length <= noticeReceiverNameMaxLength ? [] : ['name'];
  invalid.push(...requiredFieldErrors(draft));
  invalid.push(...activeValueErrors(draft));
  invalid.push(...channelValidationErrors(draft, hasSecret));
  const reenter = secretToReenter(draft);
  if (reenter) invalid.push(reenter);
  if (!hasUniqueSecrets(draft.configuredSecrets)) invalid.push('configuredSecrets');
  if (!hasUniqueSecrets(draft.clearSecrets)) invalid.push('clearSecrets');
  const recipientKey = draft.type === 14 ? feiShuRecipientKeys[draft.larkReceiveType] : undefined;
  if (recipientKey && isEmpty(draft[recipientKey])) invalid.push(recipientKey);
  return [...new Set(invalid)];
}

function hasUniqueSecrets(keys: readonly NoticeReceiverSecretKey[]) {
  return new Set(keys).size === keys.length;
}

function activeValueErrors(draft: NoticeReceiverDraft) {
  const invalid: string[] = [];
  if (draft.type === 2 && !noticeReceiverWebhookAuthTypes.includes(draft.hookAuthType)) {
    invalid.push('hookAuthType');
  }
  if (draft.type === 14 && !noticeReceiverLarkReceiveTypes.includes(draft.larkReceiveType)) {
    invalid.push('larkReceiveType');
  }
  if (
    draft.type === 10 &&
    draft.agentId !== null &&
    (!Number.isSafeInteger(draft.agentId) || draft.agentId < 0 || draft.agentId > noticeReceiverAgentIdMax)
  ) {
    invalid.push('agentId');
  }
  return invalid;
}

export function buildNoticeReceiverPayload(draft: NoticeReceiverDraft) {
  requireValidNoticeReceiverDraft(draft);
  const options: Record<string, string | number | string[]> = {};
  const active = activeNoticeReceiverDefinition(draft.type);
  for (const definition of active.fields) {
    const value = draft[definition.key];
    if (definition.secret) {
      const key = definition.key as NoticeReceiverSecretKey;
      if (draft.clearSecrets.includes(key)) continue;
      if (typeof value === 'string' && value.trim()) options[key] = value.trim();
      continue;
    }
    if (typeof value === 'string') {
      if (value.trim() || definition.key === 'hookAuthType') options[definition.key] = value.trim();
    } else if (value != null) options[definition.key] = value;
  }
  const clearSecrets = draft.clearSecrets.filter(key => noticeReceiverSecretKeys(draft.type).includes(key));
  if (clearSecrets.length) options.clearSecrets = clearSecrets;
  return { ...(draft.id == null ? {} : { id: draft.id }), name: draft.name.trim(), type: draft.type, options };
}

function requireValidNoticeReceiverDraft(draft: NoticeReceiverDraft) {
  const invalid = validateNoticeReceiverDraft(draft);
  if (invalid.length > 0) throw new NoticeReceiverInputError(invalid);
}

class NoticeReceiverInputError extends Error {
  readonly code = 'NOTICE_RECEIVER_INPUT_INVALID';
  readonly fields: readonly string[];

  constructor(fields: readonly string[]) {
    super('Invalid notice receiver input');
    this.name = 'NoticeReceiverInputError';
    this.fields = fields;
  }
}

export function expectedNoticeReceiverEvidence(draft: NoticeReceiverDraft) {
  const payload = buildNoticeReceiverPayload(draft);
  const activeSecrets = noticeReceiverSecretKeys(draft.type);
  const configuredSecrets = activeSecrets.filter(key => {
    if (draft.clearSecrets.includes(key)) return false;
    return draft.configuredSecrets.includes(key) || Boolean(draft[key].trim());
  });
  const options = Object.fromEntries(
    Object.entries(payload.options).filter(
      ([key]) => key !== 'clearSecrets' && !activeSecrets.includes(key as NoticeReceiverSecretKey)
    )
  );
  return { options, configuredSecrets };
}

export function noticeReceiverDraftFromDetail(receiver: NoticeReceiver): NoticeReceiverDraft {
  const draft = {
    ...createNoticeReceiverDraft(),
    id: receiver.id,
    name: receiver.name,
    type: receiver.type,
    ...receiver.options,
    originalOptions: { ...receiver.options },
    configuredSecrets: [...receiver.configuredSecrets],
    clearSecrets: []
  } as NoticeReceiverDraft;
  return { ...draft, savedDestination: savedSecretDestination(draft) };
}

export function selectNoticeReceiverType(draft: NoticeReceiverDraft, type: NoticeReceiverType): NoticeReceiverDraft {
  const selected = { ...createNoticeReceiverDraft(), name: draft.name, type };
  return draft.id === undefined ? selected : { ...selected, id: draft.id, savedDestination: draft.savedDestination };
}

export function updateNoticeReceiverDraft(draft: NoticeReceiverDraft, patch: Partial<NoticeReceiverDraft>) {
  const replacements = noticeReceiverSecretKeys(draft.type).filter(key => {
    const value = patch[key];
    return typeof value === 'string' && Boolean(value.trim());
  });
  const next = { ...draft, ...patch, clearSecrets: draft.clearSecrets.filter(key => !replacements.includes(key)) };
  if (draft.type === 2 && patch.hookAuthType === 'None') next.hookAuthToken = '';
  return next;
}

export function setNoticeReceiverSecretCleared(
  draft: NoticeReceiverDraft,
  key: NoticeReceiverSecretKey,
  cleared: boolean
): NoticeReceiverDraft {
  if (!noticeReceiverSecretKeys(draft.type).includes(key)) return draft;
  return {
    ...draft,
    [key]: cleared ? '' : draft[key],
    clearSecrets: cleared ? [...new Set([...draft.clearSecrets, key])] : draft.clearSecrets.filter(item => item !== key)
  };
}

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

import type { NoticeReceiverOptionKey, NoticeReceiverSecretKey, NoticeReceiverType } from './notice-receiver-catalog';
import type { NoticeReceiverDraft } from './notice-receiver-types';

type SecretBinding = { secret: NoticeReceiverSecretKey; destination: readonly NoticeReceiverOptionKey[] };

// Keep aligned with validateReusedSecretDestination in NoticeReceiverContractMapper, which enforces the rule.
const secretBindings: Partial<Record<NoticeReceiverType, SecretBinding>> = {
  2: { secret: 'hookAuthToken', destination: ['hookUrl', 'hookAuthType'] },
  7: { secret: 'tgBotToken', destination: ['tgUserId', 'tgMessageThreadId'] },
  9: { secret: 'discordBotToken', destination: ['discordChannelId'] },
  15: { secret: 'ntfyToken', destination: ['ntfyServerUrl', 'ntfyTopic'] },
  18: { secret: 'barkDeviceKey', destination: ['barkServerUrl'] }
};

function destinationOf(draft: NoticeReceiverDraft, binding: SecretBinding) {
  return binding.destination.map(key => String(draft[key] ?? '').trim());
}

/** The destination a saved secret belongs to. The webhook URL is write-only, so it is blank until replaced. */
export function savedSecretDestination(draft: NoticeReceiverDraft): NoticeReceiverDraft['savedDestination'] {
  const binding = secretBindings[draft.type];
  if (!binding || !draft.configuredSecrets.includes(binding.secret)) return null;
  return { type: draft.type, values: destinationOf(draft, binding) };
}

/** The saved secret that has to be entered again because its destination changed, if any. */
export function secretToReenter(draft: NoticeReceiverDraft): NoticeReceiverSecretKey | null {
  const saved = draft.savedDestination;
  const binding = secretBindings[draft.type];
  if (!binding || saved?.type !== draft.type) return null;
  if (draft.type === 2 && draft.hookAuthType === 'None') return null;
  if (draft[binding.secret].trim() || draft.clearSecrets.includes(binding.secret)) return null;
  const changed = destinationOf(draft, binding).some((value, index) => value !== saved.values[index]);
  return changed ? binding.secret : null;
}

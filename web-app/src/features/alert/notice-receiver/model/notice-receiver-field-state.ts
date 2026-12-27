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

import type { NoticeReceiverDraft } from './notice-receiver-types';
import type { NoticeReceiverSecretKey, ReceiverFieldDefinition } from './notice-receiver-catalog';
import { requiredReplacement } from './notice-receiver-channel-validation';

export function receiverFieldState(definition: ReceiverFieldDefinition, draft: NoticeReceiverDraft) {
  if (!fieldIsVisible(definition, draft)) return null;
  const secretKey = definition.secret ? (definition.key as NoticeReceiverSecretKey) : null;
  const configured = secretKey ? draft.configuredSecrets.includes(secretKey) : false;
  const cleared = secretKey ? draft.clearSecrets.includes(secretKey) : false;
  const disabledAuth = secretKey === 'hookAuthToken' && draft.hookAuthType === 'None';
  const replacement = configured && requiredReplacement(draft) === secretKey;
  const required = fieldIsRequired(definition, draft) || (replacement && !disabledAuth);

  const hint = replacement ? replacementHint(disabledAuth, draft) : undefined;
  return { secretKey, configured, cleared, disabledAuth, replacement, required, hint };
}

function replacementHint(disabledAuth: boolean, draft: NoticeReceiverDraft) {
  if (!disabledAuth) return 'noticeReceivers.secret.destinationChanged';
  return draft.hookUrl.trim() ? 'noticeReceivers.secret.disableFirst' : 'noticeReceivers.secret.confirmDisable';
}
function fieldIsVisible(field: ReceiverFieldDefinition, draft: NoticeReceiverDraft) {
  if (field.key === 'hookAuthToken')
    return draft.hookAuthType !== 'None' || draft.configuredSecrets.includes('hookAuthToken');
  if (draft.type !== 14) return true;
  if (field.key === 'userId') return draft.larkReceiveType === 0;
  if (field.key === 'chatId') return draft.larkReceiveType === 1;
  if (field.key === 'partyId') return draft.larkReceiveType === 2;
  return true;
}

function fieldIsRequired(field: ReceiverFieldDefinition, draft: NoticeReceiverDraft) {
  if (field.required) return true;
  if (field.key === 'hookAuthToken') return draft.hookAuthType !== 'None';
  if (draft.type !== 14) return false;
  if (field.key === 'userId') return draft.larkReceiveType === 0;
  if (field.key === 'chatId') return draft.larkReceiveType === 1;
  if (field.key === 'partyId') return draft.larkReceiveType === 2;
  return false;
}

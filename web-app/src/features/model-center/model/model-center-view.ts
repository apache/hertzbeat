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

import type { ModelProfile, ModelVerification, ModelVerificationRead, ProfileWrite } from './model-contract';
import type { AgentProviderViewModel } from '@/features/ai-workspace';
export type ReturnTypeOfModelCenter = {
  editor: ModelProfile | null | undefined;
  edit: (value: ModelProfile | null | undefined) => void;
  providers: AgentProviderViewModel;
  busy: boolean;
  failed: boolean;
  needsLatest: boolean;
  reloadEditor: () => Promise<void>;
  errorCode?: string | undefined;
  families: { data: string[] | undefined; isPending: boolean; isError: boolean; refetch: () => Promise<unknown> };
  verifications: ModelVerificationRead;
  testing: string | undefined;
  test: (revision: string) => Promise<void>;
  testError: string | undefined;
  publish: (write: ProfileWrite) => Promise<void>;
};

export function supportsProfileCapability(
  provider: { type: string; protocol?: string | null | undefined },
  capability: ProfileWrite['capability'] | undefined
) {
  if (provider.type === 'chatgpt-plan' || provider.type === 'bedrock-iam') return false;
  return (
    capability !== 'VISION' ||
    (provider.type === 'openai-compatible' && (provider.protocol ?? 'chat-completions') === 'chat-completions')
  );
}

export function mergeVerifiedReceipts(history: ModelVerification[] | undefined, confirmed: ModelVerification[]) {
  if (!confirmed.length) return history;
  const receipts = new Map(history?.map(receipt => [receipt.revisionId, receipt]));
  for (const receipt of confirmed) {
    const previous = receipts.get(receipt.revisionId);
    if (!previous || previous.checkedAt < receipt.checkedAt) receipts.set(receipt.revisionId, receipt);
  }
  return [...receipts.values()];
}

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
import { credentialBindingFor, matchingCredentialOrigin, type Credential } from '@/features/credentials';
import type { SupportedLocale } from '@/core/i18n/locale';
import { practiceOrigin } from '../model/inspection-practice';
import type { RecordingCredentialInput } from '../model/recording-authentication';

export const sampleLogin = { username: 'oncall-demo', password: 'Practice-Only-42!' };
type SiteLabels = Required<
  Pick<RecordingCredentialInput, 'usernameLabel' | 'passwordLabel' | 'submitLabel' | 'readyText'>
>;
type Catalog = { inspection: { practice: { siteFields: SiteLabels } } };
const catalogs = import.meta.glob<Catalog | (() => Promise<Catalog>)>('/src/assets/i18n/*.json', { import: 'default' });
export async function practiceSiteLabels(locale: SupportedLocale) {
  const source = await catalogs['/src/assets/i18n/' + locale.toLowerCase() + '.json']!();
  const catalog = typeof source === 'function' ? await source() : source;
  return catalog.inspection.practice.siteFields;
}

const practiceSite = (origin: string) => matchingCredentialOrigin(origin, practiceOrigin);
export function practiceOnlyAccount(account: Credential) {
  return (
    !account.revoked &&
    (!account.targetOrigin || practiceSite(account.targetOrigin)) &&
    !account.bindings?.some(grant => !practiceSite(grant.targetOrigin))
  );
}
export function practiceBinding(account: Credential) {
  return practiceOnlyAccount(account) ? credentialBindingFor(account, practiceOrigin) : undefined;
}
export type PracticeAccountReceipt = { account: Credential; binding?: string };
type Consent = {
  receipt: PracticeAccountReceipt | undefined;
  labels: SiteLabels;
  create: () => Promise<Credential>;
  grant: (reference: string, origin: string) => Promise<{ targetOrigin: string; reference: string; revoked: boolean }>;
  bind: (input: RecordingCredentialInput) => Promise<void>;
  check: () => void;
  remember: (receipt: PracticeAccountReceipt) => void;
};

export async function configurePracticeAccount(consent: Consent) {
  let receipt = consent.receipt;
  consent.check();
  if (!receipt) {
    receipt = { account: await consent.create() };
    consent.remember(receipt);
  }
  if (receipt.binding === undefined) {
    consent.check();
    const grant = await consent.grant(receipt.account.reference, practiceOrigin);
    if (grant.revoked || !grant.reference || !practiceSite(grant.targetOrigin))
      throw new Error('CREDENTIAL_TARGET_MISMATCH');
    receipt = { ...receipt, binding: grant.reference };
    consent.remember(receipt);
  }
  consent.check();
  await consent.bind({
    ...consent.labels,
    loginMode: 'manual',
    credentialRef: receipt.account.reference,
    credentialBindingRef: receipt.binding!
  });
}

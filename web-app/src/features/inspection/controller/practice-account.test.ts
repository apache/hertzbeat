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
import { expect, it, vi } from 'vitest';
import {
  configurePracticeAccount,
  practiceBinding,
  practiceSiteLabels,
  type PracticeAccountReceipt
} from './practice-account';
import english from '@/assets/i18n/en-us.json';
import { practiceOrigin } from '../model/inspection-practice';
import type { Credential } from '@/features/credentials';

const account: Credential = {
  id: 'sample',
  reference: 'sample@1',
  version: 1,
  kind: 'WEB_LOGIN',
  name: 'Practice operator',
  accountMask: 'o***',
  targetOrigin: '',
  revoked: false,
  updatedAt: 1
};
const labels = {
  usernameLabel: 'Username',
  passwordLabel: 'Password',
  submitLabel: 'Sign in',
  readyText: 'Open monitor list'
};
vi.mock('@/assets/i18n/ja-jp.json', () => ({
  default: () => Promise.resolve({ inspection: { practice: { siteFields: labels } } })
}));

it('loads the requested practice site labels from production loaders and development objects', async () => {
  await expect(practiceSiteLabels('ja-JP')).resolves.toEqual(labels);
  await expect(practiceSiteLabels('en-US')).resolves.toEqual(english.inspection.practice.siteFields);
});

function setup() {
  let receipt: PracticeAccountReceipt | undefined;
  const create = vi.fn().mockResolvedValue(account);
  const grant = vi.fn().mockResolvedValue({ targetOrigin: practiceOrigin, reference: 'grant', revoked: false });
  const bind = vi.fn().mockResolvedValue(undefined);
  const check = vi.fn();
  const submit = () =>
    configurePracticeAccount({
      receipt,
      labels,
      create,
      grant,
      bind,
      check,
      remember: value => {
        receipt = value;
      }
    });
  return { create, grant, bind, check, submit };
}
it('resumes at the first unconfirmed operation and binds the exact manual site labels', async () => {
  const state = setup();
  state.grant.mockRejectedValueOnce(new Error('grant refused'));
  await expect(state.submit()).rejects.toThrow('grant refused');
  expect(state.bind).not.toHaveBeenCalled();
  state.bind.mockRejectedValueOnce(new Error('writer lost'));
  await expect(state.submit()).rejects.toThrow('writer lost');
  await state.submit();
  expect(state.create).toHaveBeenCalledTimes(1);
  expect(state.grant).toHaveBeenCalledTimes(2);
  expect(state.grant).toHaveBeenCalledWith(account.reference, practiceOrigin);
  expect(state.bind).toHaveBeenLastCalledWith({
    ...labels,
    loginMode: 'manual',
    credentialRef: account.reference,
    credentialBindingRef: 'grant'
  });
});
it('stops before granting or linking when the live context changes after creation', async () => {
  const state = setup();
  state.create.mockImplementationOnce(() => {
    state.check.mockImplementation(() => {
      throw new Error('stale');
    });
    return Promise.resolve(account);
  });
  await expect(state.submit()).rejects.toThrow('stale');
  expect(state.grant).not.toHaveBeenCalled();
  expect(state.bind).not.toHaveBeenCalled();
});
it.each([practiceOrigin, practiceOrigin + ':80'])(
  'accepts the server origin representation %s when reusing and granting',
  async origin => {
    const binding = { reference: 'grant', targetOrigin: origin, revoked: false };
    expect(practiceBinding({ ...account, bindings: [binding] })).toBe('grant');
    expect(practiceBinding({ ...account, targetOrigin: origin })).toBe('');
    expect(
      practiceBinding({ ...account, bindings: [{ ...binding, targetOrigin: practiceOrigin + ':8080' }] })
    ).toBeUndefined();
    const state = setup();
    state.grant.mockResolvedValue(binding);
    await state.submit();
    expect(state.bind).toHaveBeenCalledOnce();
  }
);
it('offers only active credentials dedicated to the exact practice site', () => {
  const binding = { reference: 'grant', targetOrigin: practiceOrigin, revoked: false };
  expect(practiceBinding(account)).toBeUndefined();
  expect(practiceBinding({ ...account, bindings: [binding] })).toBe('grant');
  expect(practiceBinding({ ...account, bindings: [{ ...binding, revoked: true }] })).toBeUndefined();
  expect(practiceBinding({ ...account, revoked: true, bindings: [binding] })).toBeUndefined();
  expect(practiceBinding({ ...account, targetOrigin: 'https://another.test', bindings: [binding] })).toBeUndefined();
  expect(
    practiceBinding({ ...account, bindings: [binding, { ...binding, targetOrigin: 'https://another.test' }] })
  ).toBeUndefined();
});

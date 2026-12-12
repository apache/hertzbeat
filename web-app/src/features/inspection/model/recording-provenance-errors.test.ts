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
import { expect, it } from 'vitest';
import en from '@/assets/i18n/en-us.json';
import cn from '@/assets/i18n/zh-cn.json';
import tw from '@/assets/i18n/zh-tw.json';
import ja from '@/assets/i18n/ja-jp.json';
import pt from '@/assets/i18n/pt-br.json';
import { errorKey } from './browser-workspace-status';
import { workflowAuthorizationErrorKey } from './workflow-authorization';

const codes = [
  'BROWSER_TARGET_RECORDING_PROVENANCE_REQUIRED',
  'BROWSER_TARGET_RECORDING_PROVENANCE_INCOMPLETE',
  'BROWSER_TARGET_RECORDING_REALM_AMBIGUOUS',
  'BROWSER_TARGET_RECORDING_RESTART_PROVENANCE_REQUIRED'
] as const;
it.each(codes)('explains %s in both recording and authorization without requesting repeated approval', code => {
  const key = `inspection.execution.error.${code}`;
  expect(errorKey(code)).toBe(key);
  expect(errorKey(code, undefined, true)).toBe(key);
  expect(workflowAuthorizationErrorKey(new Error(code))).toBe(key);
});
it.each([en, cn, tw, ja, pt])('provides four distinct actionable messages in every supported catalog', catalog => {
  const messages = codes.map(code => catalog[`inspection.execution.error.${code}`]);
  expect(new Set(messages).size).toBe(4);
  for (const message of messages) expect(message.length).toBeGreaterThan(20);
});
it('distinguishes missing provenance from unfinished recording without changing ordinary authorization', () => {
  expect(cn['inspection.execution.error.BROWSER_TARGET_RECORDING_PROVENANCE_REQUIRED']).toContain(
    '\u91cd\u65b0\u6b63\u5e38\u5f55\u5236'
  );
  expect(cn['inspection.execution.error.BROWSER_TARGET_RECORDING_PROVENANCE_INCOMPLETE']).toContain(
    '\u505c\u6b62\u5f55\u5236\u5e76\u7ed3\u675f\u6d4f\u89c8\u5668'
  );
  expect(cn['inspection.execution.error.BROWSER_TARGET_RECORDING_REALM_AMBIGUOUS']).toContain(
    '\u591a\u4e2a\u6267\u884c\u6765\u6e90'
  );
  expect(workflowAuthorizationErrorKey(new Error('BROWSER_TARGET_AUTHORIZATION_REQUIRED'))).toBe(
    'inspection.authorization.required'
  );
});

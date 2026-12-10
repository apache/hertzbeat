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
import { workflowAuthorizationErrorKey } from './workflow-authorization';
import { errorKey } from './browser-workspace-status';
it('explains the blocked WebSocket requirement without suggesting another selectable profile', () => {
  const code = 'BROWSER_TARGET_WEBSOCKET_UNSUPPORTED';
  expect(workflowAuthorizationErrorKey(new Error(code))).toBe(`inspection.execution.error.${code}`);
  expect(errorKey(code)).toBe(`inspection.execution.error.${code}`);
});
it.each([
  ['BROWSER_TARGET_AUTHORIZATION_REQUIRED', 'browserDomain.evidence.APPROVABLE'],
  ['BROWSER_TARGET_HARD_DENY', 'browserDomain.evidence.HARD_DENY'],
  ['BROWSER_TARGET_DNS_UNRESOLVED', 'browserDomain.evidence.UNRESOLVED'],
  ['BROWSER_TARGET_POLICY_CONFLICT', 'browserDomain.errors.conflict']
])('describes %s without reporting a disconnected browser', (code, key) => {
  expect(errorKey(code)).toBe(key);
});

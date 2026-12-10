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
import { describe, expect, it } from 'vitest';
import { createInstance } from 'i18next';
import en from '@/assets/i18n/en-us.json';
import zh from '@/assets/i18n/zh-cn.json';
import {
  nodeTitle,
  executionState,
  executionStepState,
  executionAction,
  executionDuration,
  executionError
} from './workflow-presentation';
describe('inspection language presentation', () => {
  it('explains unsupported browser boundaries in both languages', async () => {
    const i18n = createInstance();
    await i18n.init({ lng: 'en-US', resources: { 'en-US': { translation: en }, 'zh-CN': { translation: zh } } });
    for (const [language, catalog] of [
      ['en-US', en],
      ['zh-CN', zh]
    ] as const) {
      await i18n.changeLanguage(language);
      for (const code of ['FRAME_ORIGIN_NOT_ALLOWED', 'NAVIGATION_ORIGIN_NOT_ALLOWED', 'UNSUPPORTED_POPUP'] as const) {
        expect(executionError(i18n.t, code)).toBe(catalog.inspection.failureKind[code]);
      }
    }
  });

  it('switches system titles and enums while preserving custom values', async () => {
    const i18n = createInstance();
    await i18n.init({ lng: 'en-US', resources: { 'en-US': { translation: en }, 'zh-CN': { translation: zh } } });
    expect(nodeTitle(i18n.t, 'plan-login', 'login', { title: 'Open page' })).toBe(en.inspection.node.login);
    await i18n.changeLanguage('zh-CN');
    expect(nodeTitle(i18n.t, 'plan-login', 'login', { title: 'Open page' })).toBe(zh.inspection.node.login);
    expect(nodeTitle(i18n.t, 'plan-login', 'login', { title: 'Open page', titleSource: 'custom' })).toBe('Open page');
    expect(nodeTitle(i18n.t, 'my-node', 'login', { title: 'Open page' })).toBe('Open page');
    expect(executionState(i18n.t, 'SUCCEEDED')).toBe(zh['inspection.execution.state.SUCCEEDED']);
    expect(executionAction(i18n.t, 'inspection')).toBe(zh['inspection.execution.action.inspection']);
    expect(executionStepState(i18n.t, 'tap', 'PASSED')).toBe(zh['inspection.execution.state.COMPLETED']);
    expect(executionStepState(i18n.t, 'assert', 'PASSED')).toBe(zh['inspection.execution.state.PASSED']);
    expect(executionError(i18n.t, 'BUSINESS_ASSERTION_FAILURE')).toBe(
      zh['inspection.execution.error.ASSERTION_FAILED']
    );
    expect(executionDuration('zh-CN', 1234)).not.toContain('ms');
    expect(executionDuration('en-US', 1234)).toContain('ms');
  });
});

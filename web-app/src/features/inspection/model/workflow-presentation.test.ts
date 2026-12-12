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
import ja from '@/assets/i18n/ja-jp.json';
import pt from '@/assets/i18n/pt-br.json';
import zh from '@/assets/i18n/zh-cn.json';
import tw from '@/assets/i18n/zh-tw.json';
import { RECORDED_ACTION_TYPES } from './browser-actions';
import { assertionModes } from './browser-assertion';
import {
  nodeTitle,
  executionState,
  executionStepState,
  executionAction,
  executionDuration,
  executionError
} from './workflow-presentation';
describe('inspection language presentation', () => {
  it('preserves assertion outcomes and marks successful recorded actions completed', async () => {
    const i18n = createInstance();
    await i18n.init({ lng: 'en-US', resources: { 'en-US': { translation: en } } });
    for (const type of assertionModes) {
      expect(executionStepState(i18n.t, type, 'PASSED'), type).toBe(en['inspection.execution.state.PASSED']);
      expect(executionStepState(i18n.t, type, 'FAILED'), type).toBe(en['inspection.execution.state.FAILED']);
    }
    for (const type of RECORDED_ACTION_TYPES) {
      expect(executionStepState(i18n.t, type, 'PASSED'), type).toBe(en['inspection.execution.state.COMPLETED']);
    }
  });

  it.each([
    ['en-US', en],
    ['ja-JP', ja],
    ['pt-BR', pt],
    ['zh-CN', zh],
    ['zh-TW', tw]
  ] as const)(
    'names inspection steps and explains missing evidence in %s without fallback',
    async (language, catalog) => {
      const i18n = createInstance();
      await i18n.init({ lng: language, fallbackLng: false, resources: { [language]: { translation: catalog } } });
      for (const type of [...assertionModes, ...RECORDED_ACTION_TYPES]) {
        const key = `inspection.execution.step.${type}`;
        expect(i18n.exists(key), key).toBe(true);
        expect(i18n.t(key).trim(), key).not.toBe('');
        expect(i18n.t(key), key).not.toBe(i18n.t('inspection.execution.step.unknown'));
      }
      for (const code of [
        'MISSING',
        'STALE',
        'UNAVAILABLE',
        'AMBIGUOUS',
        'TIME_UNAVAILABLE',
        'NON_NUMERIC',
        'MODEL_CAPABILITY_OR_REVISION_UNAVAILABLE'
      ]) {
        expect(executionError(i18n.t, code), code).not.toBe(i18n.t('inspection.execution.error.unknown'));
      }
    }
  );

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

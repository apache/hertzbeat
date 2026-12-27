/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import en from '@/assets/i18n/en-us.json';
import zhCN from '@/assets/i18n/zh-cn.json';
import zhTW from '@/assets/i18n/zh-tw.json';

beforeEach(() => {
  vi.resetModules();
  document.documentElement.lang = 'en';
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.removeItem('hertzbeat.locale');
  document.documentElement.removeAttribute('lang');
});

it('sets the document language on cold start and switches it with the actual locale catalog', async () => {
  localStorage.setItem('hertzbeat.locale', 'zh-CN');
  const { initializeI18n, loadLocale } = await import('./i18n');
  const runtime = await initializeI18n();
  expect(runtime.t('common.loading')).toBe(zhCN.common.loading);
  expect(document.documentElement.lang).toBe('zh-CN');

  await expect(loadLocale('zh-TW')).resolves.toBe(true);
  expect(runtime.t('common.loading')).toBe(zhTW.common.loading);
  expect(document.documentElement.lang).toBe('zh-TW');
});

it('uses the resolved resource language for browser negotiation and resource fallback', async () => {
  vi.spyOn(navigator, 'language', 'get').mockReturnValue('en-GB');
  const { initializeI18n, loadLocale } = await import('./i18n');
  const runtime = await initializeI18n();
  expect(document.documentElement.lang).toBe('en-US');

  runtime.addResourceBundle('pt-BR', 'translation', {});
  await loadLocale('pt-BR');
  expect(runtime.language).toBe('pt-BR');
  expect(runtime.resolvedLanguage).toBe('en-US');
  expect(runtime.t('common.loading')).toBe(en.common.loading);
  expect(document.documentElement.lang).toBe(runtime.resolvedLanguage);
});

it('keeps the document in sync when a competing request aborts during a non-cancellable publication', async () => {
  localStorage.setItem('hertzbeat.locale', 'en-US');
  const { initializeI18n, loadLocale } = await import('./i18n');
  const runtime = await initializeI18n();
  const inFlight = new AbortController();
  const competing = new AbortController();
  const published: string[] = [];
  let replacement: Promise<boolean> | undefined;
  runtime.on('languageChanged', () => published.push(document.documentElement.lang));
  runtime.once('languageChanging', () => {
    inFlight.abort();
    replacement = loadLocale('pt-BR', { signal: competing.signal });
    competing.abort();
  });

  await expect(loadLocale('zh-TW', { signal: inFlight.signal })).resolves.toBe(false);
  await expect(replacement).resolves.toBe(false);
  expect(runtime.resolvedLanguage).toBe('zh-TW');
  expect(document.documentElement.lang).toBe(runtime.resolvedLanguage);
  await expect(loadLocale('ja-JP')).resolves.toBe(true);
  expect(published).toEqual(['zh-TW', 'ja-JP']);
});

it('loads and switches catalogs with no HTML document', async () => {
  vi.stubGlobal('document', undefined);
  localStorage.setItem('hertzbeat.locale', 'zh-CN');
  const { initializeI18n, loadLocale } = await import('./i18n');
  const runtime = await initializeI18n();
  await expect(loadLocale('zh-TW')).resolves.toBe(true);
  expect(runtime.t('common.loading')).toBe(zhTW.common.loading);
});

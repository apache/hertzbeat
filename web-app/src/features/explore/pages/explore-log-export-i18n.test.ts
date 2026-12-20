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

import { expect, it } from 'vitest';
import en from '@/assets/i18n/explore/en-us.json';
import ja from '@/assets/i18n/explore/ja-jp.json';
import pt from '@/assets/i18n/explore/pt-br.json';
import zh from '@/assets/i18n/explore/zh-cn.json';
import tw from '@/assets/i18n/explore/zh-tw.json';

it.each([en, ja, pt, zh, tw])('labels every download scope and failure in the current locale', catalog => {
  const labels = catalog.explore.logExport;
  for (const key of [
    'action',
    'page',
    'results',
    'all',
    'source',
    'changed',
    'recordLimit',
    'limit',
    'bounded',
    'size',
    'precision',
    'failed'
  ] as const) {
    expect(labels[key].trim()).not.toBe('');
  }
  expect(new Set([labels.page, labels.results, labels.all]).size).toBe(3);
});

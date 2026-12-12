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
import { MAX_BROWSER_STEPS, MAX_RECORDED_ACTIONS } from './browser-step-budget';

it.each([en, cn, tw, ja, pt])(
  'describes both recording and complete check budgets in each runtime catalog',
  catalog => {
    const recording = catalog.inspection.browser.recording;
    expect(recording.hint).toContain(String(MAX_RECORDED_ACTIONS));
    expect(recording.limit).toContain(String(MAX_RECORDED_ACTIONS));
    expect(recording.budget).toContain(String(MAX_BROWSER_STEPS));
    expect(catalog['inspection.execution.error.BROWSER_STEP_LIMIT']).toBe(recording.budget);
  }
);

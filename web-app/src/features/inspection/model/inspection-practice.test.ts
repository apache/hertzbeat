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
import { practiceDraftLocale, practiceEntryUrl, practiceOrigin } from './inspection-practice';
import type { RecordingDraft } from './recording-workspace';

it.each([
  ['ZH_tw', 'zh-tw'],
  ['ja-JP', 'ja-jp'],
  ['pt-br', 'pt-br'],
  ['zh-CN', 'zh-cn'],
  ['de-DE', 'en-us'],
  [undefined, 'en-us']
])('uses the supported practice locale for %s', (language, tag) => {
  expect(practiceEntryUrl(language)).toBe(practiceOrigin + '/' + tag + '/');
});
it('requires the exact fixed entry and an independent matching graph target', () => {
  const targetUrl = practiceEntryUrl('en-US');
  const draft = (direct: string, graph: string) =>
    ({
      content: {
        recording: { direct: { targetUrl: direct } },
        canvas: { nodes: [{ type: 'openPage', data: { targetUrl: graph } }] }
      }
    }) as RecordingDraft;
  expect(practiceDraftLocale(draft(targetUrl, targetUrl))).toBe('en-US');
  for (const other of [
    targetUrl + 'monitors',
    targetUrl + '?other=1',
    targetUrl.replace('.invalid/', '.invalid.example/'),
    practiceEntryUrl('pt-BR')
  ]) {
    expect(practiceDraftLocale(draft(targetUrl, other))).toBeUndefined();
  }
  expect(practiceDraftLocale(draft(targetUrl + 'monitors', targetUrl + 'monitors'))).toBeUndefined();
});

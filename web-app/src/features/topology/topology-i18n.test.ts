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

import en from '@/assets/i18n/en-us.json';
import ja from '@/assets/i18n/ja-jp.json';
import pt from '@/assets/i18n/pt-br.json';
import zhCn from '@/assets/i18n/zh-cn.json';
import zhTw from '@/assets/i18n/zh-tw.json';

describe('topology locale contract', () => {
  it('keeps topology copy aligned and navigation labels populated across all five locales', () => {
    const locales = [en, ja, pt, zhCn, zhTw] as unknown as LocaleCatalog[];
    const expected = flatten(locales[0]!.topology);

    locales.forEach(locale => {
      expect(locale.menu.topology.trim()).not.toBe('');
      expect(flatten(locale.topology)).toEqual(expected);
    });
    expect(expected).toContain('evidence.runtimeFailure');
    expect(expected).toContain('metrics.unavailable');
    expect(expected).toContain('detail.directionUpstream');
    expect(expected).toContain('detail.directionDownstream');
  });

  it('keeps direction labels distinct from inspector count labels without duplicate JSON keys', () => {
    const locales = [en, ja, pt, zhCn, zhTw] as unknown as LocaleCatalog[];
    locales.forEach(locale => {
      const detail = locale.topology.detail;
      const directionUpstream = String(detail.directionUpstream).trim();
      const directionDownstream = String(detail.directionDownstream).trim();
      const countedUpstream = String(detail.upstream).trim();
      const countedDownstream = String(detail.downstream).trim();
      expect(directionUpstream).not.toBe('');
      expect(directionDownstream).not.toBe('');
      expect(directionUpstream).not.toContain('{{count}}');
      expect(directionDownstream).not.toContain('{{count}}');
      expect(countedUpstream).toContain('{{count}}');
      expect(countedDownstream).toContain('{{count}}');
      expect(directionUpstream).not.toBe(countedUpstream);
      expect(directionDownstream).not.toBe(countedDownstream);
    });
  });
});

type LocaleCatalog = {
  menu: { topology: string };
  topology: Record<string, unknown> & { detail: Record<string, unknown> };
};

function flatten(value: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(value)
    .flatMap(([key, item]) => {
      const path = prefix ? `${prefix}.${key}` : key;
      return item && typeof item === 'object' && !Array.isArray(item)
        ? flatten(item as Record<string, unknown>, path)
        : [path];
    })
    .sort();
}

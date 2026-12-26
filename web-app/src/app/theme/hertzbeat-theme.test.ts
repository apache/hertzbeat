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

import { theme } from 'antd';
import { describe, expect, it } from 'vitest';

import appStyles from '../styles.css?raw';
import { createHertzBeatTheme, getHertzBeatVisualTokens } from '@/shared/theme/hertzbeat-theme';

describe('HertzBeat semantic theme', () => {
  it('uses the same fonts in Ant Design, charts and native text with regional CJK fallbacks', () => {
    const token = theme.getDesignToken(createHertzBeatTheme('default'));
    const { sans, mono } = getHertzBeatVisualTokens('default').font;
    expect(token.fontFamily).toBe(sans);
    expect(sans).toContain('var(--hb-font-cjk, system-ui)');
    const styles = appStyles.replace(/\s+/g, ' ');
    expect(styles).toContain(`--hb-font-family-sans: ${sans}`);
    expect(styles).toContain(`--hb-font-family-mono: ${mono}`);
    for (const [locale, region] of [
      ['zh-CN', 'SC'],
      ['zh-TW', 'TC'],
      ['ja-JP', 'JP']
    ]) {
      const rule = appStyles.split(`:lang(${locale})`)[1]?.split('}')[0];
      expect(rule, locale).toContain(`Noto Sans CJK ${region}`);
    }
  });

  it('maps the dense purple operator tokens into Ant Design', () => {
    const theme = createHertzBeatTheme('dark');

    expect(theme.token).toMatchObject({
      colorPrimary: '#9b5bb3',
      colorError: '#e15b5d',
      colorErrorText: '#e15b5d',
      colorErrorTextActive: '#e15b5d',
      colorErrorTextHover: '#e46a6b',
      colorLink: '#b97bca',
      colorLinkActive: '#b97bca',
      colorLinkHover: '#c18ad0',
      colorBgElevated: '#14171e',
      borderRadius: 5,
      borderRadiusLG: 6,
      controlHeight: 32,
      fontSize: 13
    });
    expect(theme.components?.Menu).toMatchObject({
      itemBorderRadius: 4,
      itemHeight: 32,
      itemSelectedBg: '#211a26'
    });
    expect(theme.components?.Button).toMatchObject({
      borderRadius: 5,
      colorError: '#e15b5d',
      colorErrorActive: '#e15b5d',
      colorErrorHover: '#e46a6b',
      controlHeight: 32,
      defaultShadow: 'none',
      fontWeight: 600,
      primaryShadow: 'none'
    });
    expect(theme.components?.Input).toMatchObject({
      activeBorderColor: '#a96abd',
      activeShadow: '0 0 0 2px rgba(155, 91, 179, 0.16)',
      hoverBorderColor: '#7a8190'
    });
    expect(theme.components?.Select).toMatchObject({
      activeBorderColor: '#a96abd',
      activeOutlineColor: 'rgba(155, 91, 179, 0.16)',
      optionHeight: 32,
      optionSelectedBg: '#211a26'
    });
    expect(theme.components?.Tabs).toMatchObject({
      horizontalItemGutter: 24,
      inkBarColor: '#9b5bb3',
      itemSelectedColor: '#eceef3'
    });
    expect(theme.components?.Pagination).toMatchObject({ itemSize: 28 });
    expect(theme.components?.Layout).toMatchObject({
      bodyBg: '#0d0f14',
      headerBg: '#101218',
      siderBg: '#101218'
    });
  });

  it('keeps raised and selected surfaces in each runtime theme hierarchy', () => {
    expect(createHertzBeatTheme('dark')).toMatchObject({
      token: { colorBgElevated: '#14171e' },
      components: { Menu: { itemSelectedBg: '#211a26' } }
    });
    expect(createHertzBeatTheme('compact')).toMatchObject({
      token: { colorBgElevated: '#14171e' },
      components: { Menu: { itemSelectedBg: '#211a26' } }
    });
    expect(createHertzBeatTheme('default')).toMatchObject({
      token: {
        colorBgElevated: '#ffffff',
        colorError: '#b42318',
        colorErrorText: '#b42318',
        colorErrorTextActive: '#8f1c13',
        colorErrorTextHover: '#9f2117',
        colorLink: '#71357f',
        colorLinkActive: '#512459',
        colorLinkHover: '#63306f'
      },
      components: {
        Input: { hoverBorderColor: '#89919e' },
        Menu: { itemSelectedBg: '#f7f0f8' },
        Select: { optionSelectedBg: '#f7f0f8' }
      }
    });
  });

  it.each(['dark', 'default', 'compact'] as const)(
    'enables the Ant variable contract for the %s theme',
    runtimeTheme => {
      const themeConfig = createHertzBeatTheme(runtimeTheme);
      const tokens = theme.getDesignToken(themeConfig);

      expect(themeConfig.cssVar).toBe(true);
      expect(tokens).toMatchObject({
        borderRadius: expect.any(Number),
        colorBorderSecondary: expect.any(String),
        colorError: expect.any(String),
        colorFillQuaternary: expect.any(String),
        colorTextSecondary: expect.any(String)
      });
    }
  );
});

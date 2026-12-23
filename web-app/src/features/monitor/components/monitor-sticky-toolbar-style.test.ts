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

import { describe, expect, it } from 'vitest';
import toolbarCss from './monitor-list.module.css?raw';
import tableCss from './monitor-list-table.module.css?raw';
import shellCss from '@/layout/shell/hertzbeat-shell.module.css?raw';
import layoutCss from '@/shared/operational-page/operational-layout.module.css?raw';

describe('monitor sticky toolbar scroll ownership', () => {
  it('shares the secondary identity line while allowing long tag values to wrap', () => {
    expect(tableCss).toMatch(/\.name\s*\{[^}]*display:\s*flex;[^}]*flex-wrap:\s*wrap;/s);
    expect(tableCss).toMatch(/\.name > \.identityLine:first-child\s*\{[^}]*flex-basis:\s*100%;/s);
    expect(tableCss).toMatch(/\.rowLabels\s*\{[^}]*max-width:\s*100%;[^}]*align-items:\s*center;/s);
    expect(tableCss).toMatch(
      /\.rowLabels :global\(\.ant-tag\)\s*\{[^}]*white-space:\s*normal;[^}]*overflow-wrap:\s*anywhere;/s
    );
  });

  it('pins the complete command band below the existing shell header', () => {
    expect(toolbarCss).toMatch(/\.stickyToolbar\s*\{[^}]*position:\s*sticky/s);
    expect(toolbarCss).toMatch(/\.stickyToolbar\s*\{[^}]*row-gap:\s*var\(--hb-toolbar-gap\)/s);
    expect(toolbarCss).toMatch(/top:\s*var\(--hb-shell-header-height,\s*52px\)/);
    expect(toolbarCss).toMatch(/background:\s*var\(--hb-bg-canvas\)/);
  });
  it('lets sticky form actions follow the document without changing other page modes', () => {
    expect(shellCss).toContain(
      ".content:has([data-hb-operational-page][data-mode='form'] [data-hb-operational-form-actions])"
    );
  });
  it('shares the document scrollport with entity navigation but keeps table scrolling local to monitors', () => {
    expect(shellCss).toMatch(
      /\.content:has\(\[data-monitor-sticky-toolbar\]\),\s*\.content:has\(\[data-entity-detail-navigation\]\)\s*\{[^}]*overflow-x:\s*clip;[^}]*overflow-y:\s*visible/s
    );
    expect(shellCss).toMatch(
      /\.content:has\(\[data-monitor-sticky-toolbar\]\)\s+\[data-hb-operational-result-region\]\s*\{[^}]*overflow-x:\s*auto/s
    );
  });
  it('keeps wrapped mobile controls usable in a bounded band', () => {
    expect(toolbarCss).toMatch(
      /@media\s*\(max-width:\s*800px\)\s*\{\s*\.stickyToolbar\s*\{[^}]*max-height:\s*60dvh;[^}]*overflow-y:\s*auto/s
    );
  });
  it('wraps filters and row controls in their own containers without hiding data cells', () => {
    expect(toolbarCss).toMatch(/@container monitor-controls[^{}]*\{\s*\.filterFields\s*\{[^}]*repeat\(2,/);
    expect(toolbarCss).toMatch(/\.filterFields > :first-child\s*\{[^}]*grid-column:\s*1 \/ -1/);
    const rows = tableCss.split('@container monitor-results')[1];
    expect(rows).toMatch(/:global\(\.ant-table-tbody > tr\)\s*\{[^}]*display:\s*grid/);
    expect(rows).not.toMatch(/:global\(td[^{}]*\{[^}]*display:\s*none/);
    expect(layoutCss).toMatch(/\.aligned :global\(\.ant-btn:focus-visible\)[^{}]*\{[^}]*--hb-focus-ring/);
  });
});

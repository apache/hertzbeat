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

import objectStoreStyles from '@/features/settings/object-store/components/object-store.module.css?raw';
import formStyles from '@/shared/operational-page/operational-form.module.css?raw';
import operationalPageStyles from '@/shared/operational-page/operational-page.module.css?raw';

function ruleBody(css: string, selector: RegExp) {
  const body = css.match(selector)?.groups?.body;
  expect(body).toBeDefined();
  return body ?? '';
}

describe('settings form layout contract', () => {
  it('bounds authoring width and lets short settings fields stack on small screens', () => {
    const form = ruleBody(formStyles, /\.form\s*\{(?<body>[^}]*)\}/);
    const fields = ruleBody(formStyles, /\.fields\s*\{(?<body>[^}]*)\}/);

    expect(form).toMatch(/width:\s*min\(100%,\s*680px\)/);
    expect(fields).toMatch(/repeat\(auto-fit,\s*minmax\(min\(100%,\s*16rem\),\s*1fr\)\)/);
  });

  it('keeps object storage as an adaptive provider workspace', () => {
    const surface = ruleBody(objectStoreStyles, /\.surface\s*\{(?<body>[^}]*)\}/);
    const workspace = ruleBody(objectStoreStyles, /\.workspace\s*\{(?<body>[^}]*)\}/);
    const field = ruleBody(objectStoreStyles, /\.field\s*\{(?<body>[^}]*)\}/);

    expect(surface).toMatch(/width:\s*min\(100%,\s*840px\)/);
    expect(workspace).toMatch(/grid-template-columns:\s*238px minmax\(0,\s*1fr\)/);
    expect(field).not.toMatch(/190px/);
  });

  it('aligns default form actions with the left edge of the control rail', () => {
    const actions = ruleBody(operationalPageStyles, /\.formActions\s*\{(?<body>[^}]*)\}/);
    expect(actions).toMatch(/justify-content:\s*flex-start/);
  });
});

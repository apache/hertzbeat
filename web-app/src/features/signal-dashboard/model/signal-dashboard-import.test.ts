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
import { dashboardGrids, parseHertzBeatDashboardDocument } from '@/platform/perses';
import fixture from '@/platform/perses/model/fixtures/supported-dashboard.json';
import { readDashboardImportFile, validateDashboardImport } from './signal-dashboard-import';

function byteBoundaryDocument() {
  const document = parseHertzBeatDashboardDocument(fixture);
  const panel = structuredClone(document.spec.panels.logs!);
  panel.spec.display.name = 'é'.repeat(255);
  panel.spec.display.description = 'é'.repeat(512);
  document.spec.panels = {};
  document.spec.layouts[0] = { kind: 'Grid', spec: { items: [] } };
  for (let index = 0; index < 24; index++) {
    document.spec.panels['p' + index] = structuredClone(panel);
    dashboardGrids(document.spec.layouts)[0]!.items.push({
      x: 0,
      y: index * 8,
      width: 24,
      height: 8,
      content: { $ref: '#/spec/panels/p' + index }
    });
  }
  const bytes = () => new TextEncoder().encode(JSON.stringify(document)).length;
  for (const panel of Object.values(document.spec.panels)) {
    const query = panel.spec.queries[0]!.spec.plugin.spec.query;
    if (query.signal !== 'logs') throw new Error('Log fixture');
    query.search = 'a';
    const remaining = 65535 - bytes();
    query.search = 'é'.repeat(Math.min(512, Math.floor((remaining + 1) / 2)));
    if (65535 - bytes() <= 1) break;
  }
  document.spec.display.description += 'a'.repeat(65535 - bytes());
  expect(bytes()).toBe(65535);
  return document;
}
it('reimports readable standard JSON at the compact storage byte boundary', async () => {
  const document = byteBoundaryDocument();
  expect(parseHertzBeatDashboardDocument(document)).toEqual(document);
  const file = browserFile(JSON.stringify(document, null, 2));
  expect(file.size).toBeGreaterThan(65535);
  expect(parseHertzBeatDashboardDocument(JSON.parse(await readDashboardImportFile(file)))).toEqual(document);
});
it('retains the compact storage limit even though readable upload whitespace is allowed', async () => {
  const document = byteBoundaryDocument();
  document.spec.display.description += 'é';
  const file = browserFile(JSON.stringify(document, null, 2));
  const uploaded = await readDashboardImportFile(file);
  expect(() => parseHertzBeatDashboardDocument(JSON.parse(uploaded))).toThrow('UTF-8');
  expect(validateDashboardImport(uploaded)).toEqual({ code: 'documentSize' });
});
it('rejects oversized upload text before reading it', async () => {
  const file = browserFile(' '.repeat(256 * 1024 + 1));
  await expect(readDashboardImportFile(file)).rejects.toThrow('too large');
});

it('applies the 256 KiB upload limit to UTF-8 bytes for pasted documents and files', async () => {
  const text = 'é'.repeat(128 * 1024);
  expect(validateDashboardImport(text)).toEqual({ code: 'syntax' });
  await expect(readDashboardImportFile(browserFile(text))).resolves.toBe(text);
  expect(validateDashboardImport(text + ' ')).toEqual({ code: 'fileSize' });
  await expect(readDashboardImportFile(browserFile(text + ' '))).rejects.toMatchObject({ code: 'fileSize' });
});

it('accepts an uppercase JSON extension and strips a UTF-8 BOM', async () => {
  const json = JSON.stringify(fixture);
  const file = browserFile(String.fromCharCode(0xfeff) + json, 'DASHBOARD.JSON');
  expect(await readDashboardImportFile(file)).toBe(json);
});

it('rejects a renamed non-JSON file and reports the wrong field or layout', async () => {
  await expect(readDashboardImportFile(browserFile('{}', 'dashboard.txt'))).rejects.toMatchObject({ code: 'fileType' });
  const doc = structuredClone(fixture);
  doc.metadata.project = 'other';
  expect(validateDashboardImport(JSON.stringify(doc))).toEqual({ code: 'field', path: 'metadata.project' });
  doc.metadata.project = 'hertzbeat';
  doc.spec.layouts[0]!.spec.items = [];
  expect(validateDashboardImport(JSON.stringify(doc))).toEqual({ code: 'layout' });
});

function browserFile(text: string, name = 'dashboard.json'): File {
  const file = new File([text], name, { type: 'application/json' });
  Object.defineProperty(file, 'text', { value: () => Promise.resolve(text) });
  return file;
}

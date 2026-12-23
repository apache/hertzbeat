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

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';
import { i18n, initializeI18n, loadLocale } from './i18n';
import { supportedLocales } from './locale';

// Catalog shape checks cannot catch a literal key missing in every language.
function translationCalls() {
  const references = new Map<string, string[]>();
  for (const file of readdirSync('src', { recursive: true, encoding: 'utf8' })) {
    if (!/\.tsx?$/u.test(file) || /\.(?:test|spec|d)\.tsx?$/u.test(file)) continue;
    const text = readFileSync(join('src', file), 'utf8');
    if (!/\bt\s*\(/u.test(text)) continue;
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest);
    function visit(node: ts.Node) {
      if (ts.isCallExpression(node)) {
        const fn = ts.isPropertyAccessExpression(node.expression) ? node.expression.name : node.expression;
        const key = node.arguments[0];
        if (ts.isIdentifier(fn) && fn.text === 't' && key && ts.isStringLiteralLike(key)) {
          const line = source.getLineAndCharacterOfPosition(key.getStart(source)).line + 1;
          const sites = references.get(key.text) ?? [];
          sites.push(file + ':' + line);
          references.set(key.text, sites);
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  return references;
}

it('resolves literal UI translation calls in each loaded locale without falling back to English', async () => {
  const references = translationCalls();
  expect(references.has('common.save')).toBe(true);
  await initializeI18n();
  const missing: string[] = [];
  for (const lng of supportedLocales) {
    await loadLocale(lng);
    for (const [key, sites] of references) {
      if (!i18n.exists(key, { lng, fallbackLng: false, count: 2 })) {
        missing.push(lng + ' ' + key + ' in ' + sites.join(', '));
      }
    }
  }
  expect(missing).toEqual([]);
}, 30_000);

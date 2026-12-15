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
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkLocaleAssets } from './locale-asset-budget.mjs';

test('data assets are complete and equal to source, with their bytes accounted separately', () => {
  const root = mkdtempSync(join(tmpdir(), 'locale-budget-'));
  const source = join(root, 'source');
  const assets = join(root, 'assets');
  mkdirSync(source);
  mkdirSync(assets);
  try {
    writeFileSync(join(source, 'en-us.json'), '{"hello":"world"}');
    assert.equal(checkLocaleAssets(source, assets).failures.length, 1);
    writeFileSync(join(assets, 'locale-en-us-hash.json'), '{"hello":"world"}');
    const valid = checkLocaleAssets(source, assets);
    assert.deepEqual(valid.failures, []);
    assert.equal(valid.bytes, 17);
    assert.ok(valid.gzipBytes > 0);
    writeFileSync(join(assets, 'locale-en-us-hash.json'), '{"hello":"changed"}');
    assert.match(checkLocaleAssets(source, assets).failures[0], /differs/);
    writeFileSync(join(assets, 'locale-unexpected-hash.json'), '{}');
    assert.match(checkLocaleAssets(source, assets).failures.join(' '), /unexpected/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

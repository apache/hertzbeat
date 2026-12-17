/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to you under the Apache License, Version 2.0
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
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { transformWithOxc } from 'vite';

const source = readFileSync(new URL('./locale-catalog-plugin.ts', import.meta.url), 'utf8');
const compiled = await transformWithOxc(source, 'locale-catalog-plugin.ts', { target: 'es2023' });
const moduleUrl = code => `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`;
const { localeCatalogPlugin } = await import(moduleUrl(compiled.code));

function compile(plugin, id) {
  const assets = new Map();
  const result = plugin.transform.call(
    {
      emitFile(asset) {
        const key = `asset${assets.size}`;
        assets.set(key, asset);
        return key;
      }
    },
    '',
    id
  );
  return { code: result?.code, assets };
}

async function evaluate({ code, assets }) {
  const resolved = code.replace(/import\.meta\.ROLLUP_FILE_URL_(asset\d+)/g, (_, key) => {
    const asset = assets.get(key);
    return JSON.stringify(`data:application/json;base64,${Buffer.from(asset.source).toString('base64')}`);
  });
  return (await import(moduleUrl(resolved))).default();
}

test('catalog assets preserve every value and prototype-like own keys without compiling the data as JS', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'hzb-catalog-'));
  try {
    const data = JSON.parse('{"__proto__":{"polluted":"only-data"}}');
    data.longSharedCatalogKey = 'Shared text: \\u65e5 \\"quoted\\" \\n <script> & {{count}}';
    data.nested = [false, null, 42, { longSharedCatalogKey: data.longSharedCatalogKey }];
    writeFileSync(join(directory, 'one.json'), JSON.stringify(data));
    const plugin = localeCatalogPlugin(directory);
    const generated = compile(plugin, join(directory, 'one.json'));
    assert.equal(generated.assets.size, 1);
    assert.ok(generated.code.length < 1000);
    assert.equal(generated.code.includes(data.longSharedCatalogKey), false);
    const output = await evaluate(generated);
    assert.deepEqual(output, data);
    assert.equal(Object.getPrototypeOf(output), Object.prototype);
    assert.equal(Object.hasOwn(output, '__proto__'), true);
    assert.equal(compile(plugin, join(directory, '..', 'outside.json')).code, undefined);
    assert.equal(compile(plugin, join(directory, 'one.json') + '?raw').code, undefined);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('cached modules retain their content-addressed asset while updates receive new content', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'hzb-catalog-watch-'));
  try {
    const old = { longSharedCatalogKey: 'Shared original translation' };
    writeFileSync(join(directory, 'one.json'), JSON.stringify(old));
    const plugin = localeCatalogPlugin(directory);
    const cached = compile(plugin, join(directory, 'one.json'));
    const changed = { longSharedCatalogKey: 'Updated translation', extra: 'new' };
    writeFileSync(join(directory, 'one.json'), JSON.stringify(changed));
    const updated = compile(plugin, join(directory, 'one.json'));
    assert.deepEqual(await evaluate(cached), old);
    assert.deepEqual(await evaluate(updated), changed);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('a transient asset failure can be retried using the already imported module', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'hzb-catalog-retry-'));
  try {
    writeFileSync(join(directory, 'one.json'), '{"value":"fixture"}');
    const generated = compile(localeCatalogPlugin(directory), join(directory, 'one.json'));
    const data = 'data:application/json,%7B%22value%22%3A%22fixture%22%7D';
    const code = generated.code.replace('import.meta.ROLLUP_FILE_URL_asset0', JSON.stringify(data));
    const transport = `let failed = false;
      const fetch = async url => {
        if (failed) return globalThis.fetch(url);
        failed = true;
        return { ok: false, status: 503 };
      };`;
    const { default: load } = await import(moduleUrl(transport + code));
    await assert.rejects(load(), /LOCALE_ASSET_UNAVAILABLE:503/);
    assert.deepEqual(await load(), { value: 'fixture' });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

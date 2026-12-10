/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

test('optional source package includes runtime and lock, never logs or local proof data', async () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const cache = await mkdtemp(join(tmpdir(), 'hb-package-contract-'));
  try {
    const output = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts', '--cache', cache],
      { cwd: root, encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] });
    const manifest = JSON.parse(output)[0];
    const runtime = (await readdir(join(root, 'src'))).filter(name => name.endsWith('.mjs') && !name.endsWith('.test.mjs'));
    const expected = ['package.json', 'pnpm-lock.yaml', 'LICENSE', 'NOTICE', 'README.md',
      'NATIVE-LINUX.md', 'scripts/doctor.sh', 'scripts/browser-egress.sh', 'scripts/neko-automation-infobar.py', 'config/native-linux.env.example',
      'patches/playwright-core@1.56.1.patch', ...runtime.map(name => `src/${name}`)];
    // npm always strips root lockfiles; its package is not the deployment archive.
    assert.deepEqual(manifest.files.map(file => file.path).sort(), expected.filter(name => name !== 'pnpm-lock.yaml').sort());
    const first = join(cache, 'runtime-a.tar.gz');
    const second = join(cache, 'runtime-b.tar.gz');
    const installationGuide = 'BINARY-RUNTIME.md';
    for (const output of [first, second]) {
      execFileSync('python3', ['package_runtime.py', '--output', output], { cwd: root, timeout: 10000 });
      const members = execFileSync('tar', ['-tzf', output], { encoding: 'utf8' }).trim().split('\n');
      const deploymentOnly = [installationGuide, 'native/build_proxy.py', 'native/browser_proxy.go', 'native/go.mod', 'native/go.sum',
        'native/main.go', 'native/policy.go', 'native/parent_socket_darwin.go', 'native/parent_socket_other.go',
        'native/realm_routes_darwin.go', 'native/realm_routes_other.go', 'native/realm_routes_windows.go',
        'native/proxy.go', 'native/realm.go', 'native/wire.go', 'native/practice/serve.go', 'native/practice/page.html',
        ...['en-us', 'ja-jp', 'pt-br', 'zh-cn', 'zh-tw'].map(locale => `native/practice/locales/${locale}.json`),
        'target-gate/', 'target-gate/source/',
        'target-gate/source/manifest.json', 'target-gate/source/gate.js', 'build_target_gate.py', 'target-gate-signature.txt'];
      assert.deepEqual(members.sort(), [...expected, ...deploymentOnly].map(name => `browser-runtime/${name}`).sort());
    }
    assert.deepEqual(await readFile(first), await readFile(second));
    execFileSync('tar', ['-xzf', first, '-C', cache]);
    assert.deepEqual(await readFile(join(cache, 'browser-runtime', installationGuide)), await readFile(join(root, installationGuide)));
    const probe = spawnSync(process.execPath, ['src/worker.mjs', '--probe'], {
      cwd: join(cache, 'browser-runtime'), env: { PATH: process.env.PATH }, encoding: 'utf8', timeout: 10000,
    });
    assert.equal(probe.status, 1);
    assert.equal(JSON.parse(probe.stdout).errorCode, 'NODE_DEPENDENCY_MISSING');
    assert.throws(() => execFileSync('python3', ['package_runtime.py', '--output', first],
      { cwd: root, stdio: 'pipe', timeout: 10000 }));
    const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
    assert.equal(pkg.license, 'Apache-2.0');
    assert.equal(pkg.private, true);
    const apacheLicense = (await readFile(join(root, '../LICENSE'), 'utf8')).split('\n========================================================================')[0].trimEnd();
    assert.equal((await readFile(join(root, 'LICENSE'), 'utf8')).trimEnd(), apacheLicense);
    assert.equal(await readFile(join(root, 'NOTICE'), 'utf8'), await readFile(join(root, '../NOTICE'), 'utf8'));
  } finally {
    await rm(cache, { recursive: true, force: true });
  }
});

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
import { createHash, randomUUID } from 'node:crypto';
import { cp, chmod, link, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { targetGateArtifact, targetGateProvisioningDescriptor, verifyTargetGatePackage, provisionTargetGate, verifyTargetGateProvision, describeTargetGateRuntime,
  mergeTargetGateBrowserArguments, verifyTargetGateBrowserFeatures, createTargetGateFeatureGuard } from './target-gate-artifact.mjs';
import { browserEgressPolicies } from './browser-egress.mjs';

const runtime = fileURLToPath(new URL('../', import.meta.url));
const run = promisify(execFile);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const temporary = async prefix => realpath(await mkdtemp(join(tmpdir(), prefix)));
const expected = {
  extensionId: 'ancgonhnnbgkmcapkdbcpnjdjphonimp', version: '0.0.3', protocol: 'dnr-target-v1', script: 'gate.js',
  manifestSha256: 'bdf6419a7db441ae5806cc0d9b9617305bc41cd54247866e517b5980f514d463',
  scriptSha256: 'a07ec05968c32752e7e71b3859184870251c4e0b19fa48f52cf1e3e1463e5852',
  crxSha256: '734516d6a0c21d462bd2db02cbec5a0eae6463911815a8731e1d463e51dc8baf',
  sourceFingerprint: 'd2be3d5e4dfdaf791fc80f7f0c5da5ecf7da1cbeb6239e6db124c0bdf0b45215',
  ownerEncodingVersion: 'dnr-owner-typed-sha256-p1-w1-v1',
};

test('native compatibility appends only fixed UI and background features to the one original flag and preserves every other argument', () => {
  const defaults = 'AcceptCHFrame,AvoidUnnecessaryBeforeUnloadCheckSync,DestroyProfileOnBrowserClose,DialMediaRouteProvider,GlobalMediaControls,HttpsUpgrades,LensOverlay,MediaRouter,PaintHolding,ThirdPartyStoragePartitioning,Translate,AutoDeElevate,RenderDocument';
  const input = Object.freeze(['--headless', '--disable-features=' + defaults, '--enable-features=CDPScreenshotNewSurface', '--remote-debugging-pipe', 'about:blank', '--user-data-dir=/home/browser/profile']);
  const actual = mergeTargetGateBrowserArguments(input);
  assert.deepEqual(actual, input.map(value => value.startsWith('--disable-features=') ? value + ',WebUIOmniboxPopup,WebUIOmniboxAimPopup,AutofillServerCommunication' : value));
  assert.equal(actual.filter(value => value.startsWith('--disable-features=')).length, 1);
  assert.equal(input[1], '--disable-features=' + defaults);
  assert.equal(verifyTargetGateBrowserFeatures(input[1], actual), true);
});

test('native UI compatibility rejects missing, duplicate or ambiguous feature flags', () => {
  for (const args of [[], ['--disable-features', 'Foo'], ['--disable-features Foo'],
    ['--disable-features=Foo', '--disable-features=Bar'], ['--disable-features=Foo', '--disable-features=Foo'],
    ['--disable-features=Foo,Foo'], ['--disable-features=Foo,'], ['--disable-features=Foo,,Bar']]) {
    assert.throws(() => mergeTargetGateBrowserArguments(args), { code: 'BROWSER_TARGET_GATE_ARGUMENTS_REJECTED' });
  }
});

test('native UI compatibility canonicalizes an empty list and does not duplicate already disabled UI features', () => {
  assert.deepEqual(mergeTargetGateBrowserArguments(['--disable-features=']), ['--disable-features=WebUIOmniboxPopup,WebUIOmniboxAimPopup,AutofillServerCommunication']);
  assert.deepEqual(mergeTargetGateBrowserArguments(['--disable-features=Foo,WebUIOmniboxPopup']), ['--disable-features=Foo,WebUIOmniboxPopup,WebUIOmniboxAimPopup,AutofillServerCommunication']);
  const done = ['--disable-features=Foo,WebUIOmniboxPopup,WebUIOmniboxAimPopup,AutofillServerCommunication'];
  assert.deepEqual(mergeTargetGateBrowserArguments(done), done);
});

test('actual feature readback cannot omit original disabled features or substitute a second flag', () => {
  assert.throws(() => verifyTargetGateBrowserFeatures('--disable-features=Foo', ['--disable-features=WebUIOmniboxPopup,WebUIOmniboxAimPopup,AutofillServerCommunication']), { code: 'BROWSER_TARGET_GATE_ARGUMENTS_REJECTED' });
  assert.throws(() => verifyTargetGateBrowserFeatures('--disable-features=Foo', ['--disable-features=Foo,WebUIOmniboxPopup,WebUIOmniboxAimPopup,AutofillServerCommunication', '--disable-features=Bar']), { code: 'BROWSER_TARGET_GATE_ARGUMENTS_REJECTED' });
});

test('the private feature receipt requires native-ready, one valid receipt and browser-ready in order', () => {
  const receipt = { before: '--disable-features=Foo', after: '--disable-features=Foo,WebUIOmniboxPopup,WebUIOmniboxAimPopup,AutofillServerCommunication' };
  const guard = createTargetGateFeatureGuard();
  assert.equal(guard.ready, false);
  guard.nativeReady(); guard.accept(receipt); guard.markReady();
  assert.equal(guard.ready, true);
  assert.equal(guard.verify([receipt.after]), true);
  for (const order of ['before-native', 'missing-receipt', 'duplicate-receipt', 'late-receipt']) {
    const invalid = createTargetGateFeatureGuard();
    if (order !== 'before-native') invalid.nativeReady();
    if (['duplicate-receipt', 'late-receipt'].includes(order)) invalid.accept(receipt);
    if (order === 'late-receipt') invalid.markReady();
    assert.throws(() => order === 'missing-receipt' ? invalid.markReady() : invalid.accept(receipt), { code: 'BROWSER_TARGET_GATE_ARGUMENTS_REJECTED' });
    assert.equal(invalid.ready, false);
    assert.throws(() => invalid.verify([receipt.after]), { code: 'BROWSER_TARGET_GATE_ARGUMENTS_REJECTED' });
  }
});

test('malformed private feature receipts poison startup instead of permitting a later corrected receipt', () => {
  for (const value of [null, {}, { before: '--disable-features=Foo' }, { before: '--disable-features=Foo', after: '--disable-features=WebUIOmniboxPopup,WebUIOmniboxAimPopup,AutofillServerCommunication' },
    { before: '--disable-features=Foo', after: '--disable-features=Foo,WebUIOmniboxPopup,WebUIOmniboxAimPopup,AutofillServerCommunication', extra: true }]) {
    const guard = createTargetGateFeatureGuard(); guard.nativeReady();
    assert.throws(() => guard.accept(value), { code: 'BROWSER_TARGET_GATE_ARGUMENTS_REJECTED' });
    assert.throws(() => guard.accept({ before: '--disable-features=', after: '--disable-features=WebUIOmniboxPopup,WebUIOmniboxAimPopup,AutofillServerCommunication' }), { code: 'BROWSER_TARGET_GATE_ARGUMENTS_REJECTED' });
  }
});

test('closing the feature guard fences late startup receipts and commandline verification', () => {
  const receipt = { before: '--disable-features=', after: '--disable-features=WebUIOmniboxPopup,WebUIOmniboxAimPopup,AutofillServerCommunication' };
  for (const ready of [false, true]) {
    const guard = createTargetGateFeatureGuard();
    if (ready) { guard.nativeReady(); guard.accept(receipt); guard.markReady(); }
    guard.close();
    assert.equal(guard.ready, false);
    for (const action of [() => guard.nativeReady(), () => guard.accept(receipt), () => guard.markReady(), () => guard.verify([receipt.after])]) {
      assert.throws(action, { code: 'BROWSER_TARGET_GATE_ARGUMENTS_REJECTED' });
    }
  }
});
async function fixture(t) {
  const directory = await temporary('hb-gate-package-');
  t.after(() => rm(directory, { recursive: true, force: true }));
  await mkdir(join(directory, 'src'));
  for (const name of ['target-gate-artifact.mjs', 'windows-file-trust.mjs', 'windows-file-trust-source.mjs']) {
    await cp(join(runtime, 'src', name), join(directory, 'src', name));
  }
  await cp(join(runtime, 'target-gate'), join(directory, 'target-gate'), { recursive: true });
  const owner = "export const targetGateOwnerDescriptor = Object.freeze({version:'privileged-dnr-owner-v1',encodingVersion:'dnr-owner-typed-sha256-p1-w1-v1'});\n";
  await writeFile(join(directory, 'src/target-gate-owner.mjs'), owner);
  const module = await import(pathToFileURL(join(directory, 'src/target-gate-artifact.mjs')).href + '?' + randomUUID());
  return { directory, module };
}

test('only the approved packed gate identity is provisioned while all other extensions remain blocked', async () => {
  assert.deepEqual(targetGateArtifact, expected);
  assert(Object.isFrozen(targetGateArtifact));
  const receipt = await verifyTargetGatePackage();
  assert.equal(receipt.packedPath, join(runtime, 'target-gate/target-gate.crx'));
  assert.equal(receipt.sourceDirectory, join(runtime, 'target-gate/source'));
  assert.equal(receipt.extensionId, expected.extensionId);
  assert(Object.isFrozen(receipt));
  assert.deepEqual(browserEgressPolicies.ExtensionSettings, {
    '*': { installation_mode: 'blocked' }, [expected.extensionId]: { installation_mode: 'allowed' },
  });
  assert.deepEqual(browserEgressPolicies.ExtensionInstallBlocklist, ['*']);
  assert.equal(browserEgressPolicies.ExtensionInstallAllowlist, undefined);
  assert(!browserEgressPolicies.URLAllowlist.some(value => value.includes('extension')));
});

for (const mutation of ['different-script-same-id', 'different-crx', 'extra-source', 'source-symlink', 'file-hardlink', 'writable-file']) {
  test(`fixed gate package rejects ${mutation}`, async t => {
    const { directory, module } = await fixture(t);
    const source = join(directory, 'target-gate/source'), gate = join(source, 'gate.js');
    if (mutation === 'different-script-same-id') await writeFile(gate, (await readFile(gate, 'utf8')) + '\n');
    if (mutation === 'different-crx') await writeFile(join(directory, 'target-gate/target-gate.crx'), 'Cr24');
    if (mutation === 'extra-source') await writeFile(join(source, 'unexpected.json'), '{}');
    if (mutation === 'source-symlink') { const other = join(directory, 'gate-copy.js'); await cp(gate, other); await rm(gate); await symlink(other, gate); }
    if (mutation === 'file-hardlink') await link(gate, join(directory, 'gate-link.js'));
    if (mutation === 'writable-file') await chmod(gate, 0o666);
    await assert.rejects(module.verifyTargetGatePackage(), { code: 'BROWSER_TARGET_GATE_PACKAGE_REJECTED' });
  });
}

test('the private provision creates only an empty host placeholder and an exact external CRX declaration', async t => {
  const directory = await temporary('hb-gate-provision-');
  t.after(() => rm(directory, { recursive: true, force: true }));
  const value = await provisionTargetGate(directory);
  assert.equal(value.profilePlaceholder, join(directory, 'profile-placeholder'));
  assert.deepEqual(await readdir(value.profilePlaceholder), []);
  assert.equal(value.externalDirectory, join(directory, 'external-extensions'));
  assert.deepEqual(await readdir(value.externalDirectory), [expected.extensionId + '.json']);
  assert.deepEqual(JSON.parse(await readFile(join(value.externalDirectory, expected.extensionId + '.json'), 'utf8')), {
    external_crx: '/opt/hb-target-gate/target-gate.crx', external_version: '0.0.3',
  });
  assert.equal(targetGateProvisioningDescriptor.profile.path, '/home/browser/profile');
  assert.equal(targetGateProvisioningDescriptor.profile.filesystem, 'tmpfs');
  assert.equal(targetGateProvisioningDescriptor.profile.hostBind, false);
  assert(targetGateProvisioningDescriptor.mounts.every(value => value.readOnly));
  assert.equal(targetGateProvisioningDescriptor.ownerGeneration, 'stable-node-owner-v1');
  assert.equal(targetGateProvisioningDescriptor.nativeEpoch, 'separate-authority-epoch-v1');
  await verifyTargetGateProvision(directory, value);
  await writeFile(join(value.profilePlaceholder, 'unexpected-state'), 'synthetic');
  await assert.rejects(verifyTargetGateProvision(directory, value), { code: 'BROWSER_TARGET_GATE_PROVISION_REJECTED' });
  await assert.rejects(provisionTargetGate(directory), { code: 'BROWSER_TARGET_GATE_PROVISION_REJECTED' });
});

test('realm description binds actual browser and owner-adapter source bytes without random host paths', async t => {
  const { directory, module } = await fixture(t);
  const chromium = join(directory, 'chromium');
  await writeFile(chromium, Buffer.from([0x7f,0x45,0x4c,0x46,1]), { mode: 0o700 });
  const first = await module.describeTargetGateRuntime(chromium);
  assert.equal(first.provisioning.version, 'fixed-crx-private-tmpfs-profile-v2');
  assert.deepEqual(first.provisioning.uiFeatureCompatibility, { version: 'native-omnibox-ui-suppression-v1',
    disabledFeatures: ['WebUIOmniboxPopup', 'WebUIOmniboxAimPopup'], merge: 'single-disable-features-preserve-prefix-v1' });
  const previous = structuredClone(first);
  previous.provisioning.version = 'fixed-crx-private-tmpfs-profile-v1';
  delete previous.provisioning.uiFeatureCompatibility;
  assert.notEqual(hash(JSON.stringify(first)), hash(JSON.stringify(previous)));
  assert.equal(first.chromiumSha256, hash(await readFile(chromium)));
  assert.equal(first.ownerAdapter.sourceSha256, hash(await readFile(join(directory, 'src/target-gate-owner.mjs'))));
  assert.equal(first.ownerAdapter.version, 'privileged-dnr-owner-v1');
  assert(!JSON.stringify(first).includes(directory));
  await writeFile(chromium, Buffer.from([0x7f,0x45,0x4c,0x46,2]));
  const second = await module.describeTargetGateRuntime(chromium);
  assert.notEqual(hash(JSON.stringify(first)), hash(JSON.stringify(second)));
  await writeFile(join(directory, 'src/target-gate-owner.mjs'), (await readFile(join(directory, 'src/target-gate-owner.mjs'))) + '\n');
  const third = await module.describeTargetGateRuntime(chromium);
  assert.notEqual(hash(JSON.stringify(second)), hash(JSON.stringify(third)));
});

test('the reproducible runtime source package carries exactly the fixed approved gate assets', async t => {
  const directory = await temporary('hb-gate-package-tar-');
  t.after(() => rm(directory, { recursive: true, force: true }));
  const output = join(directory, 'runtime.tar.gz');
  await run('python3', [join(runtime, 'package_runtime.py'), '--output', output]);
  const { stdout } = await run('python3', ['-c', "import hashlib,json,sys,tarfile\nwith tarfile.open(sys.argv[1]) as t:\n assert all(t.getmember(name).isdir() and t.getmember(name).mode==0o755 for name in ['browser-runtime/target-gate','browser-runtime/target-gate/source'])\n print(json.dumps({m.name:hashlib.sha256(t.extractfile(m).read()).hexdigest() for m in t if m.isfile() and '/target-gate/' in m.name}))", output]);
  assert.deepEqual(JSON.parse(stdout), {
    'browser-runtime/target-gate/source/gate.js': expected.scriptSha256,
    'browser-runtime/target-gate/source/manifest.json': expected.manifestSha256,
  });
  await run('tar', ['-xzf', output, '-C', directory]);
  const extracted = join(directory, 'browser-runtime');
  for (let pass = 0; pass < 2; pass++) await run('python3', ['-B', join(extracted, 'build_target_gate.py')]);
  assert.deepEqual(await readFile(join(extracted, 'target-gate/target-gate.crx')), await readFile(join(runtime, 'target-gate/target-gate.crx')));
});

test('packaging rejects changed approved bytes before creating an output archive', async t => {
  const directory = await temporary('hb-gate-package-negative-');
  t.after(() => rm(directory, { recursive: true, force: true }));
  await cp(join(runtime, 'package_runtime.py'), join(directory, 'package_runtime.py'));
  await cp(join(runtime, 'build_target_gate.py'), join(directory, 'build_target_gate.py'));
  await cp(join(runtime, 'target-gate-signature.txt'), join(directory, 'target-gate-signature.txt'));
  await mkdir(join(directory, 'native'));
  await cp(join(runtime, 'native/build_proxy.py'), join(directory, 'native/build_proxy.py'));
  await cp(join(runtime, 'target-gate'), join(directory, 'target-gate'), { recursive: true });
  await writeFile(join(directory, 'target-gate/target-gate.crx'), 'Cr24');
  await assert.rejects(run('python3', [join(directory, 'package_runtime.py'), '--output', join(directory, 'should-not-exist.tar.gz')]),
    error => error.stderr.includes('PACKAGE_TARGET_GATE_REJECTED'));
  assert(!(await readdir(directory)).includes('should-not-exist.tar.gz'));
});


test('restrictive background feature appends only its token to the complete original SDK and UI prefix', () => {
  const before = '--disable-features=AcceptCHFrame,Translate,RenderDocument,WebUIOmniboxPopup,WebUIOmniboxAimPopup';
  const input = Object.freeze(['--headless', before, '--remote-debugging-pipe', 'about:blank']);
  const actual = mergeTargetGateBrowserArguments(input);
  assert.deepEqual(actual, ['--headless', before + ',AutofillServerCommunication', '--remote-debugging-pipe', 'about:blank']);
  assert.equal(input[1], before);
  assert.equal(actual.filter(value => value.startsWith('--disable-features=')).length, 1);
  assert.deepEqual(targetGateProvisioningDescriptor.backgroundNetwork, { disabledFeatures: ['AutofillServerCommunication'] });
  assert(Object.isFrozen(targetGateProvisioningDescriptor.backgroundNetwork.disabledFeatures));
});

test('restrictive background feature merge is idempotent for empty and already present subsets', () => {
  const cases = [
    ['--disable-features=', '--disable-features=WebUIOmniboxPopup,WebUIOmniboxAimPopup,AutofillServerCommunication'],
    ['--disable-features=Foo,AutofillServerCommunication', '--disable-features=Foo,AutofillServerCommunication,WebUIOmniboxPopup,WebUIOmniboxAimPopup'],
    ['--disable-features=Foo,WebUIOmniboxPopup', '--disable-features=Foo,WebUIOmniboxPopup,WebUIOmniboxAimPopup,AutofillServerCommunication'],
  ];
  for (const [before, after] of cases) {
    const actual = mergeTargetGateBrowserArguments([before]);
    assert.deepEqual(actual, [after]);
    assert.deepEqual(mergeTargetGateBrowserArguments(actual), actual);
  }
});

test('restrictive background feature guard rejects the old UI-only receipt and remains failed', () => {
  const before = '--disable-features=Foo';
  const uiOnly = before + ',WebUIOmniboxPopup,WebUIOmniboxAimPopup';
  const guard = createTargetGateFeatureGuard(); guard.nativeReady();
  assert.throws(() => guard.accept({ before, after: uiOnly }), { code: 'BROWSER_TARGET_GATE_ARGUMENTS_REJECTED' });
  assert.equal(guard.ready, false);
  assert.throws(() => guard.accept({ before, after: uiOnly + ',AutofillServerCommunication' }), { code: 'BROWSER_TARGET_GATE_ARGUMENTS_REJECTED' });
});

test('restrictive background feature readback rejects missing, drifted and duplicate feature lists', () => {
  const before = '--disable-features=Foo,WebUIOmniboxPopup,WebUIOmniboxAimPopup';
  const after = before + ',AutofillServerCommunication';
  assert.equal(verifyTargetGateBrowserFeatures(before, [after]), true);
  for (const actual of [[before], [after.replace('Foo', 'Bar')], [after + ',Unexpected'],
    [after + ',AutofillServerCommunication'], [after, '--disable-features=Bar']]) {
    assert.throws(() => verifyTargetGateBrowserFeatures(before, actual), { code: 'BROWSER_TARGET_GATE_ARGUMENTS_REJECTED' });
  }
  const guard = createTargetGateFeatureGuard(); guard.nativeReady(); guard.accept({ before, after }); guard.markReady();
  assert.throws(() => guard.verify([before]), { code: 'BROWSER_TARGET_GATE_ARGUMENTS_REJECTED' });
  assert.equal(guard.ready, false);
});

test('restrictive background descriptor changes realm input while the signed gate identity stays exact', () => {
  assert.deepEqual(targetGateArtifact, expected);
  const before = structuredClone(targetGateProvisioningDescriptor);
  delete before.backgroundNetwork;
  assert.notEqual(hash(JSON.stringify(targetGateProvisioningDescriptor)), hash(JSON.stringify(before)));
  assert.deepEqual(targetGateProvisioningDescriptor.uiFeatureCompatibility, { version: 'native-omnibox-ui-suppression-v1',
    disabledFeatures: ['WebUIOmniboxPopup', 'WebUIOmniboxAimPopup'], merge: 'single-disable-features-preserve-prefix-v1' });
});

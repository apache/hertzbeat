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
import { constants, createReadStream } from 'node:fs';
import { lstat, mkdir, open, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const freeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};
export const targetGateArtifact = freeze({
  extensionId: 'ancgonhnnbgkmcapkdbcpnjdjphonimp', version: '0.0.3', protocol: 'dnr-target-v1', script: 'gate.js',
  manifestSha256: 'bdf6419a7db441ae5806cc0d9b9617305bc41cd54247866e517b5980f514d463',
  scriptSha256: 'a07ec05968c32752e7e71b3859184870251c4e0b19fa48f52cf1e3e1463e5852',
  crxSha256: '734516d6a0c21d462bd2db02cbec5a0eae6463911815a8731e1d463e51dc8baf',
  sourceFingerprint: 'd2be3d5e4dfdaf791fc80f7f0c5da5ecf7da1cbeb6239e6db124c0bdf0b45215',
  ownerEncodingVersion: 'dnr-owner-typed-sha256-p1-w1-v1',
});
export const targetGateProvisioningDescriptor = freeze({
  version: 'fixed-crx-private-tmpfs-profile-v2',
  profile: { path: '/home/browser/profile', filesystem: 'tmpfs', options: 'size=64m,mode=700,nosuid,nodev', hostBind: false, reuse: false },
  mounts: [
    { asset: 'crx', path: '/opt/hb-target-gate/target-gate.crx', readOnly: true },
    { asset: 'source', path: '/opt/hb-target-gate/source', readOnly: true },
    { asset: 'external-declaration', path: '/home/browser/profile/External Extensions', readOnly: true },
  ],
  extensionPolicy: { global: 'blocked', allowedId: targetGateArtifact.extensionId, legacyAllowlist: false, extensionUrlException: false },
  defaultArgumentsOmitted: ['--disable-extensions', '--disable-default-apps'],
  uiFeatureCompatibility: { version: 'native-omnibox-ui-suppression-v1',
    disabledFeatures: ['WebUIOmniboxPopup', 'WebUIOmniboxAimPopup'], merge: 'single-disable-features-preserve-prefix-v1' },
  backgroundNetwork: { disabledFeatures: ['AutofillServerCommunication'] },
  ownerGeneration: 'stable-node-owner-v1', nativeEpoch: 'separate-authority-epoch-v1', counter: 'native-transport-revision-v1',
});
const assetDirectory = fileURLToPath(new URL('../target-gate', import.meta.url));
const ownerPath = fileURLToPath(new URL('./target-gate-owner.mjs', import.meta.url));
const ownerDescriptor = freeze({ version: 'privileged-dnr-owner-v1', encodingVersion: targetGateArtifact.ownerEncodingVersion });
const reject = code => { throw Object.assign(new Error(code), { code }); };
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function featureFlag(args) {
  if (!Array.isArray(args) || args.length > 256 || args.some(value => typeof value !== 'string')) reject('BROWSER_TARGET_GATE_ARGUMENTS_REJECTED');
  const matches = args.map((value, index) => ({ value, index })).filter(({ value }) => /^--disable-features(?:=|$|\s)/.test(value));
  if (matches.length !== 1 || !matches[0].value.startsWith('--disable-features=') || matches[0].value.length > 16384) reject('BROWSER_TARGET_GATE_ARGUMENTS_REJECTED');
  const flag = matches[0].value, text = flag.slice('--disable-features='.length), tokens = text ? text.split(',') : [];
  if (tokens.some(value => !/^[A-Za-z][A-Za-z0-9_.-]*$/.test(value)) || new Set(tokens).size !== tokens.length) reject('BROWSER_TARGET_GATE_ARGUMENTS_REJECTED');
  return { flag, index: matches[0].index, tokens };
}

/** Preserve the SDK's complete original feature list and all other arguments at their original positions. */
export function mergeTargetGateBrowserArguments(args) {
  const { flag, index, tokens } = featureFlag(args);
  const missing = [...targetGateProvisioningDescriptor.uiFeatureCompatibility.disabledFeatures,
    ...targetGateProvisioningDescriptor.backgroundNetwork.disabledFeatures].filter(value => !tokens.includes(value));
  const merged = flag + (missing.length ? (tokens.length ? ',' : '') + missing.join(',') : '');
  if (merged.length > 16384) reject('BROWSER_TARGET_GATE_ARGUMENTS_REJECTED');
  return args.map((value, position) => position === index ? merged : value);
}

export function verifyTargetGateBrowserFeatures(beforeFlag, actualArgs) {
  const expected = mergeTargetGateBrowserArguments([beforeFlag])[0];
  if (featureFlag(actualArgs).flag !== expected) reject('BROWSER_TARGET_GATE_ARGUMENTS_REJECTED');
  return true;
}

/** Private startup only: no missing, repeated, malformed or late frame may restore verification. */
export function createTargetGateFeatureGuard() {
  let phase = 'NATIVE_PENDING', before;
  const invalid = () => { phase = 'FAILED'; reject('BROWSER_TARGET_GATE_ARGUMENTS_REJECTED'); };
  const requirePhase = value => { if (phase !== value) invalid(); };
  return Object.freeze({
    get ready() { return phase === 'READY'; },
    nativeReady() { requirePhase('NATIVE_PENDING'); phase = 'FEATURE_PENDING'; },
    accept(value) {
      requirePhase('FEATURE_PENDING');
      try {
        if (!value || Object.keys(value).sort().join(',') !== 'after,before') invalid();
        verifyTargetGateBrowserFeatures(value.before, [value.after]);
        before = value.before; phase = 'BROWSER_PENDING';
      } catch { invalid(); }
    },
    markReady() { requirePhase('BROWSER_PENDING'); phase = 'READY'; },
    verify(args) {
      requirePhase('READY');
      try { return verifyTargetGateBrowserFeatures(before, args); } catch { invalid(); }
    },
    close() { phase = 'CLOSED'; before = undefined; },
  });
}

async function directory(path, privateOnly = false) {
  if (process.platform === 'win32') {
    const { readWindowsFiles } = await import('./windows-file-trust.mjs');
    await readWindowsFiles([{ path, operation: privateOnly ? 'private-directory' : 'directory' }]);
    return;
  }
  if (await realpath(path) !== path) throw new Error();
  const info = await lstat(path);
  if (!info.isDirectory() || info.isSymbolicLink() || ![0, process.getuid()].includes(info.uid) || info.mode & (privateOnly ? 0o077 : 0o022) ||
      (privateOnly && info.uid !== process.getuid())) throw new Error();
}
async function source(path, limit) {
  if (process.platform === 'win32') {
    const { readWindowsFiles } = await import('./windows-file-trust.mjs');
    const [bytes] = await readWindowsFiles([{ path, operation: 'source', limit }]);
    return bytes;
  }
  if (await realpath(path) !== path) throw new Error();
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.nlink !== 1 || ![0, process.getuid()].includes(info.uid) || info.mode & 0o022 || info.size > limit) throw new Error();
    const buffer = Buffer.alloc(limit + 1);
    let total = 0;
    while (total < buffer.length) {
      const { bytesRead } = await handle.read(buffer, total, buffer.length - total, total);
      if (!bytesRead) break;
      total += bytesRead;
    }
    if (total !== info.size || total > limit) throw new Error();
    return buffer.subarray(0, total);
  } finally { await handle.close(); }
}

/** Runtime-relative fixed package only. Neither workspace nor web input chooses an artifact path. */
export async function verifyTargetGatePackage() {
  try {
    const sourceDirectory = join(assetDirectory, 'source');
    const packedPath = join(assetDirectory, 'target-gate.crx');
    const filesToRead = [
      { path: join(sourceDirectory, 'manifest.json'), limit: 16384 },
      { path: join(sourceDirectory, 'gate.js'), limit: 131072 }, { path: packedPath, limit: 262144 },
    ];
    let windowsBytes;
    if (process.platform === 'win32') {
      const { readWindowsFiles } = await import('./windows-file-trust.mjs');
      const checked = await readWindowsFiles([{ path: assetDirectory, operation: 'directory' },
        { path: sourceDirectory, operation: 'directory' }, ...filesToRead.map(file => ({ ...file, operation: 'source' }))]);
      windowsBytes = checked.slice(2);
    } else {
      await directory(assetDirectory);
      await directory(sourceDirectory);
    }
    if (JSON.stringify((await readdir(assetDirectory)).sort()) !== JSON.stringify(['source', 'target-gate.crx']) ||
        JSON.stringify((await readdir(sourceDirectory)).sort()) !== JSON.stringify(['gate.js', 'manifest.json'])) throw new Error();
    const [manifestBytes, scriptBytes, packedBytes] = windowsBytes ?? await Promise.all(filesToRead.map(file => source(file.path, file.limit)));
    if (digest(manifestBytes) !== targetGateArtifact.manifestSha256 || digest(scriptBytes) !== targetGateArtifact.scriptSha256 ||
        digest(packedBytes) !== targetGateArtifact.crxSha256) throw new Error();
    const manifest = JSON.parse(manifestBytes);
    const extensionId = [...digest(Buffer.from(manifest.key, 'base64')).slice(0, 32)].map(value => String.fromCharCode(97 + parseInt(value, 16))).join('');
    const files = [{ name: 'manifest.json', sha256: digest(manifestBytes) }, { name: 'gate.js', sha256: digest(scriptBytes) }];
    if (extensionId !== targetGateArtifact.extensionId || manifest.version !== targetGateArtifact.version ||
        digest(JSON.stringify(files)) !== targetGateArtifact.sourceFingerprint) throw new Error();
    return freeze({ ...targetGateArtifact, sourceDirectory, packedPath, provisioning: targetGateProvisioningDescriptor });
  } catch { reject('BROWSER_TARGET_GATE_PACKAGE_REJECTED'); }
}

export async function provisionTargetGate(ownerDirectory) {
  const created = [];
  try {
    await directory(ownerDirectory, true);
    const artifact = await verifyTargetGatePackage();
    const profilePlaceholder = join(ownerDirectory, 'profile-placeholder'), externalDirectory = join(ownerDirectory, 'external-extensions');
    for (const path of [profilePlaceholder, externalDirectory]) { await mkdir(path, { mode: 0o700 }); created.push(path); }
    await writeFile(join(externalDirectory, targetGateArtifact.extensionId + '.json'), JSON.stringify({
      external_crx: '/opt/hb-target-gate/target-gate.crx', external_version: targetGateArtifact.version,
    }), { mode: 0o600, flag: 'wx' });
    return freeze({ ...artifact, profilePlaceholder, externalDirectory });
  } catch {
    await Promise.allSettled(created.map(path => rm(path, { recursive: true, force: true })));
    reject('BROWSER_TARGET_GATE_PROVISION_REJECTED');
  }
}

/** Launcher independently rechecks the package and its exact private declaration before entering namespaces. */
export async function verifyTargetGateProvision(directoryPath, value) {
  try {
    await directory(directoryPath, true);
    const artifact = await verifyTargetGatePackage();
    const expected = { ...artifact, profilePlaceholder: join(directoryPath, 'profile-placeholder'), externalDirectory: join(directoryPath, 'external-extensions') };
    if (JSON.stringify(value) !== JSON.stringify(expected)) throw new Error();
    await directory(expected.profilePlaceholder, true);
    if ((await readdir(expected.profilePlaceholder)).length) throw new Error();
    await directory(expected.externalDirectory, true);
    const name = targetGateArtifact.extensionId + '.json';
    if (JSON.stringify(await readdir(expected.externalDirectory)) !== JSON.stringify([name])) throw new Error();
    const text = await source(join(expected.externalDirectory, name), 1024);
    if (text.toString() !== JSON.stringify({ external_crx: '/opt/hb-target-gate/target-gate.crx', external_version: targetGateArtifact.version })) throw new Error();
    return freeze(expected);
  } catch { reject('BROWSER_TARGET_GATE_PROVISION_REJECTED'); }
}

async function chromiumDigest(chromium) {
  if (await realpath(chromium) !== chromium) throw new Error();
  const file = await open(chromium, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await file.stat();
    if (!info.isFile() || ![0, process.getuid()].includes(info.uid) || info.mode & 0o022 || info.size > 1073741824) throw new Error();
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(chromium, { fd: file.fd, autoClose: false })) hash.update(chunk);
    return hash.digest('hex');
  } finally { await file.close(); }
}

export async function describeTargetGateRuntime(chromium) {
  try {
    await verifyTargetGatePackage();
    let adapterBytes, chromiumSha256;
    if (process.platform === 'win32') {
      const { readWindowsFiles } = await import('./windows-file-trust.mjs');
      [adapterBytes, chromiumSha256] = await readWindowsFiles([{ path: ownerPath, operation: 'source', limit: 262144 },
        { path: chromium, operation: 'sha256', limit: 1073741824 }]);
    } else {
      adapterBytes = await source(ownerPath, 262144);
    }
    const adapter = await import('./target-gate-owner.mjs');
    const actual = adapter.targetGateOwnerDescriptor;
    if (!actual || JSON.stringify(Object.keys(actual).sort()) !== JSON.stringify(Object.keys(ownerDescriptor).sort()) ||
        Object.entries(ownerDescriptor).some(([key, value]) => actual[key] !== value)) throw new Error();
    if (process.platform !== 'win32') chromiumSha256 = await chromiumDigest(chromium);
    return freeze({ artifact: targetGateArtifact, provisioning: targetGateProvisioningDescriptor, chromiumSha256,
      ownerAdapter: { ...ownerDescriptor, sourceSha256: digest(adapterBytes) } });
  } catch { reject('BROWSER_TARGET_GATE_RUNTIME_REJECTED'); }
}

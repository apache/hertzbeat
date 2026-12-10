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
import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir as hostTemp } from 'node:os';
import { join } from 'node:path';
import { registerHooks } from 'node:module';
import { createHash, randomUUID } from 'node:crypto';
import test from 'node:test';
import { PassThrough, Writable } from 'node:stream';
import { windowsFileReader } from './windows-file-trust-source.mjs';

const config = { version: 'executor-target-config-v1', realm: { id: 'fixture', version: '1' },
  protectedAddresses: ['192.0.2.3'], dns: { version: 'owner-doh-udp-v1', views: [] } };
const configUrl = new URL('./egress-target-policy.mjs', import.meta.url).href;
const gateUrl = new URL('./target-gate-artifact.mjs', import.meta.url).href;
const proxyUrl = new URL('./browser-stdio-proxy.mjs', import.meta.url).href;
let calls = [], fail = false;

// Substitute only the OS permission boundary. The package pins and operator schema still run.
export async function readWindowsFiles(requests) {
  calls.push(...requests);
  if (fail) throw Error('unavailable');
  const { readFile } = await import('node:fs/promises');
  return Promise.all(requests.map(async ({ path, operation }) => {
    if (operation === 'directory' || operation === 'private-directory' || operation === 'executable') return;
    const bytes = await readFile(path);
    return operation === 'sha256' ? createHash('sha256').update(bytes).digest('hex') : bytes;
  }));
}

test('Windows config and fixed package both require an affirmative OS file check', async t => {
  const dir = await realpath(await mkdtemp(join(hostTemp(), 'hb-win-file-contract-')));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'config.json');
  await writeFile(path, JSON.stringify(config), { mode: 0o600 });
  const hook = registerHooks({ resolve(spec, ctx, next) {
    if (spec === './windows-file-trust.mjs' && [configUrl, gateUrl, proxyUrl].includes(ctx.parentURL)) return { url: import.meta.url, shortCircuit: true };
    return next(spec, ctx);
  } });
  const { readExecutorTargetConfig } = await import(configUrl);
  const { verifyTargetGatePackage, describeTargetGateRuntime } = await import(gateUrl);
  const { openBrowserStdioProxy } = await import(proxyUrl);
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  const getuid = Object.getOwnPropertyDescriptor(process, 'getuid');
  try {
    Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
    if (getuid) Object.defineProperty(process, 'getuid', { ...getuid, value: undefined });
    assert.deepEqual(await readExecutorTargetConfig(path), config);
    assert.equal((await verifyTargetGatePackage()).extensionId, 'ancgonhnnbgkmcapkdbcpnjdjphonimp');
    assert.deepEqual(calls.map(c => c.operation), ['private-file', 'directory', 'directory', 'source', 'source', 'source']);
    const runtime = await describeTargetGateRuntime(path);
    assert.equal(runtime.chromiumSha256, createHash('sha256').update(JSON.stringify(config)).digest('hex'));
    assert.deepEqual(calls.slice(-2).map(c => c.operation), ['source', 'sha256']);
    fail = true;
    await assert.rejects(readExecutorTargetConfig(path), { code: 'BROWSER_EGRESS_OPERATOR_CONFIG_INVALID' });
    await assert.rejects(verifyTargetGatePackage(), { code: 'BROWSER_TARGET_GATE_PACKAGE_REJECTED' });
    const targetPolicy = { protocol: 'managed-target-v1', grants: [], dns: config.dns,
      binding: { principal: 'fixture', workspace: '', rootFlowId: 'flow', targetId: 'site', collectorZone: 'test',
        browserSessionId: randomUUID(), revision: '0', expiresAt: Date.now() + 30_000 } };
    await assert.rejects(openBrowserStdioProxy({ binary: process.execPath, targetPolicy }), { code: 'BROWSER_EGRESS_PROXY_MISSING' });
    assert.equal(calls.at(-1).operation, 'executable');
  } finally {
    fail = false;
    if (getuid) Object.defineProperty(process, 'getuid', getuid);
    Object.defineProperty(process, 'platform', platform);
    hook.deregister();
  }
});

let shellCall, response, locked;
export const tmpdir = () => 'C:\\Temp';
export function execFile(shell, args, options, callback) {
  const stdout = new PassThrough();
  function finish(error, output) { locked = false; stdout.end(); callback(error, output); }
  const stdin = new Writable({ write(chunk, _enc, done) {
    if (chunk.toString() === 'started\n') {
      finish(null, response[0] + '\r\n' + JSON.stringify(response));
    } else {
      const [bytes, request] = chunk.toString().trimEnd().split('\n');
      shellCall = { shell, args, options, definition: Buffer.from(bytes, 'base64'), input: JSON.parse(Buffer.from(request, 'base64')) };
      if (shellCall.input[0].operation === 'proxy-digest') {
        locked = true;
        stdout.write(response[0] + '\r\n');
      } else finish(null, JSON.stringify(response));
    }
    done();
  } });
  return { stdin, stdout, kill() { stdin.destroy(); finish(Error('stopped'), ''); } };
}

test('Windows helper fixes the interpreter and program, bounds the wire and refuses ambiguous paths', async () => {
  const url = new URL('./windows-file-trust.mjs?wire', import.meta.url).href;
  const hook = registerHooks({ resolve(spec, ctx, next) {
    if (ctx.parentURL === url && ['node:os', 'node:child_process'].includes(spec)) return { url: import.meta.url, shortCircuit: true };
    return next(spec, ctx);
  } });
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  const previousReport = process.report.getReport;
  try {
    const reader = await import(url);
    Object.defineProperty(process, 'platform', { ...platform, value: 'win32' });
    process.report.getReport = () => ({ sharedObjects: ['C:\\OS\\System32\\KERNEL32.DLL'] });
    const path = "C:\\Fixture\\sample 'Ω'.json", request = { path, operation: 'private-file', limit: 4 };
    response = ['YQ=='];
    assert.deepEqual(await reader.readWindowsFiles([request]), [Buffer.from('a')]);
    assert.equal(shellCall.shell, 'C:\\OS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe');
    assert.deepEqual(shellCall.args.slice(0, -1), ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand']);
    assert.ok(shellCall.args.at(-1).length < 32000);
    const program = Buffer.from(shellCall.args.at(-1), 'base64').toString('utf16le');
    assert.ok(!program.includes(path));
    assert.equal(shellCall.definition.toString(), windowsFileReader);
    assert.ok(program.includes(createHash('sha256').update(shellCall.definition).digest('hex')));
    assert.deepEqual(shellCall.input, [request]);
    for (const invalid of [[], ['%%%'], ['YQ==='], ['YWJjZGU='], [null]]) {
      response = invalid;
      await assert.rejects(reader.readWindowsFiles([request]), /WINDOWS_FILE_TRUST_UNAVAILABLE/);
    }
    response = ['OK'];
    await assert.rejects(reader.readWindowsFiles([{ path, operation: 'sha256', limit: 32 }]), /WINDOWS_FILE_TRUST_UNAVAILABLE/);
    shellCall = undefined;
    for (const value of ['relative.json', '\\\\host\\share\\a', '\\\\?\\C:\\a', 'C:\\a:stream', 'C:\\x\\..\\a',
      'C:\\NUL.json', 'C:\\a.', 'C:\\a ']) {
      await assert.rejects(reader.readWindowsFiles([{ ...request, path: value }]), /WINDOWS_FILE_TRUST_UNAVAILABLE/);
    }
    await assert.rejects(reader.readWindowsFiles([{ path, operation: 'executable' }]), /WINDOWS_FILE_TRUST_UNAVAILABLE/);
    await assert.rejects(reader.readWindowsFiles([{ path, operation: ['executable'] }]), /WINDOWS_FILE_TRUST_UNAVAILABLE/);
    assert.equal(shellCall, undefined);
    const binary = 'C:\\Fixture\\proxy.exe';
    response = ['a'.repeat(64)];
    assert.equal(await reader.withWindowsProxyExecutable(binary, async () => { assert.equal(locked, true); }), response[0]);
    assert.deepEqual(shellCall.input, [{ path: binary, operation: 'proxy-digest', limit: 67108864 }]);
    assert.equal(locked, false);
    const cancelled = Error('runtime_cancelled');
    await assert.rejects(reader.withWindowsProxyExecutable(binary, () => { throw cancelled; }), error => error === cancelled);
    assert.equal(locked, false);
    await assert.rejects(reader.withWindowsProxyExecutable(binary, () => { response = ['b'.repeat(64)]; }), /WINDOWS_FILE_TRUST_UNAVAILABLE/);
    assert.equal(locked, false);
    response = ['bad'];
    let started = false;
    await assert.rejects(reader.withWindowsProxyExecutable(binary, () => { started = true; }), /WINDOWS_FILE_TRUST_UNAVAILABLE/);
    assert.equal(started, false);

    response = ['OK'];
    const session = await reader.createWindowsSessionDirectory();
    assert.match(session, /^C:\\Temp\\hb-browser-[0-9a-f-]{36}$/);
    assert.deepEqual(shellCall.input, [{ path: session, operation: 'session-directory', limit: 0 }]);
    assert.notEqual(await reader.createWindowsSessionDirectory(), session);
    await assert.rejects(reader.readWindowsFiles([{ path: session, operation: 'session-directory' }]), /WINDOWS_FILE_TRUST_UNAVAILABLE/);
    response = [''];
    await assert.rejects(reader.createWindowsSessionDirectory(), /WINDOWS_FILE_TRUST_UNAVAILABLE/);
  } finally {
    Object.defineProperty(process, 'platform', platform);
    process.report.getReport = previousReport;
    hook.deregister();
  }
});

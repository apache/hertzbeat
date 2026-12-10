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
import { execFile } from 'node:child_process';
import { copyFile, link, mkdir, mkdtemp, open, readFile, realpath, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { readExecutorTargetConfig } from './egress-target-policy.mjs';
import { targetGateArtifact, verifyTargetGatePackage } from './target-gate-artifact.mjs';
import { createWindowsSessionDirectory, readWindowsFiles, withWindowsProxyExecutable } from './windows-file-trust.mjs';
import { windowsFileReader } from './windows-file-trust-source.mjs';

const windows = process.platform === 'win32';
const shell = windows ? join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe') : process.env.HERTZBEAT_TEST_POWERSHELL;
const run = promisify(execFile);
async function powershell(program, input) {
  const job = run(shell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(program, 'utf16le').toString('base64')],
    { windowsHide: true, timeout: 30_000, maxBuffer: 32768, encoding: 'utf8' });
  job.child.stdin.on('error', () => {});
  job.child.stdin.end(Buffer.from(JSON.stringify(input)).toString('base64') + '\n');
  return (await job).stdout.trim();
}
const readInput = '$text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::ReadLine()))';

test('compiled production ACL decision accepts read-only peers and rejects private disclosure or pathname replacement', { skip: !shell }, async () => {
  const self = 'S-1-5-21-1-2-3-1000', users = 'S-1-5-32-545', system = 'S-1-5-18', admins = 'S-1-5-32-544';
  const read = 0x120089, rw = 0x12019f, full = 0x1f01ff;
  const cases = [
    [true, self, 'private-file', { [self]: rw }], [false, self, 'private-file', { [self]: read }],
    [false, self, 'private-file', { [self]: rw, [users]: read }], [false, self, 'private-file', { [self]: rw, [system]: read }],
    [false, admins, 'private-file', { [self]: full }], [true, self, 'private-directory', { [self]: full }],
    [true, system, 'source', { [system]: full, [users]: read }], [true, admins, 'executable', { [users]: 0x1200a9 }],
    [false, users, 'executable', { [users]: read }], [false, self, 'executable', { [users]: 2 }],
    [false, self, 'directory', { [users]: 4 }], [true, system, 'ancestor', { [users]: read | 6 }],
    [false, self, 'private-file', { [self]: full }, 2], [false, self, 'private-file', { [self]: full }, 0x40000000],
    [false, self, 'private-directory', { [self]: full }, 1], [true, self, 'private-file', { [self]: rw }, 0x10000],
    ...[0x40, 0x100, 0x10000, 0x40000, 0x80000, 0x40000000, 0x10000000].map(mask => [false, system, 'ancestor', { [users]: mask }]),
  ].map(([allow, owner, op, grants, denied = 0]) => ({ allow, owner, op, grants, denied }));
  const script = `$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
${windowsFileReader}
'@
${readInput}
foreach ($c in (ConvertFrom-Json -InputObject $text)) {
  $entries = New-Object 'System.Collections.Generic.Dictionary[string,uint32]'
  foreach ($p in $c.grants.PSObject.Properties) { $entries.Add($p.Name, [uint32]$p.Value) }
  try { [HertzBeatLocalFile]::CheckAccess($c.owner, '${self}', $c.op, $entries, [uint32]$c.denied); $ok = $true }
  catch { if ($_.Exception.GetBaseException() -isnot [UnauthorizedAccessException]) { throw }; $ok = $false }
  if ($ok -ne $c.allow) { throw 'unexpected ACL result' }
}
[Console]::WriteLine('PASS')
`;
  assert.equal(await powershell(script, cases), 'PASS');
});

test('Windows handle checks read an owner-only config and reject a read-shared config created alongside it', { skip: !windows }, async t => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'hb-file-trust-')));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const config = { version: 'executor-target-config-v1', realm: { id: 'fixture', version: '1' },
    protectedAddresses: ['192.0.2.9'], dns: { version: 'owner-doh-udp-v1', views: [] } };
  const files = join(dir, 'files');
  const privatePath = join(files, 'private.json'), sharedPath = join(files, 'shared.json');
  // The new directory permits peer sibling creation. Its files receive explicit initial descriptors.
  const script = `$ErrorActionPreference = 'Stop'
${readInput}
$r = ConvertFrom-Json -InputObject $text
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$folder = [Security.AccessControl.DirectorySecurity]::new()
$folder.SetSecurityDescriptorSddlForm("O:" + $sid + "D:P(A;OICI;FA;;;" + $sid + ")(A;;0x2;;;BU)")
[IO.DirectoryInfo]::new([IO.Path]::GetDirectoryName($r.private)).Create($folder)
foreach ($name in @('private','shared')) {
  $sddl = "O:" + $sid + "D:P(A;;FA;;;" + $sid + ")"
  if ($name -eq 'shared') { $sddl += "(A;;FR;;;BU)" }
  $security = New-Object Security.AccessControl.FileSecurity
  $security.SetSecurityDescriptorSddlForm($sddl)
  $file = [IO.FileStream]::new($r.$name, [IO.FileMode]::CreateNew, [Security.AccessControl.FileSystemRights]::FullControl,
    [IO.FileShare]::None, 4096, [IO.FileOptions]::None, $security)
  try { $bytes = [Text.Encoding]::UTF8.GetBytes($r.contents); $file.Write($bytes, 0, $bytes.Length) } finally { $file.Dispose() }
}
[Console]::WriteLine('PASS')
`;
  assert.equal(await powershell(script, { private: privatePath, shared: sharedPath, contents: JSON.stringify(config) }), 'PASS');
  assert.deepEqual(await readExecutorTargetConfig(privatePath), config);
  await assert.rejects(readExecutorTargetConfig(sharedPath), { code: 'BROWSER_EGRESS_OPERATOR_CONFIG_INVALID' });
  const [bytes] = await readWindowsFiles([{ path: sharedPath, operation: 'source', limit: 98304 },
    { path: shell, operation: 'executable' }]);
  assert.equal(bytes.toString(), JSON.stringify(config));
  const copy = join(files, 'whoami.exe');
  await copyFile(join(process.env.SystemRoot, 'System32/whoami.exe'), copy);
  await assert.rejects(readWindowsFiles([{ path: copy, operation: 'executable' }]), /WINDOWS_FILE_TRUST_UNAVAILABLE/);
  await assert.rejects(readWindowsFiles([{ path: copy, operation: 'sha256', limit: 1048576 }]), /WINDOWS_FILE_TRUST_UNAVAILABLE/);
  assert.equal((await verifyTargetGatePackage()).crxSha256, targetGateArtifact.crxSha256);
  const alias = join(dir, 'junction');
  await symlink(files, alias, 'junction');
  try { await assert.rejects(readExecutorTargetConfig(join(alias, 'private.json')), { code: 'BROWSER_EGRESS_OPERATOR_CONFIG_INVALID' }); }
  finally { await unlink(alias); }
  await link(privatePath, join(dir, 'second-name.json'));
  await assert.rejects(readExecutorTargetConfig(privatePath), { code: 'BROWSER_EGRESS_OPERATOR_CONFIG_INVALID' });
});

test('Windows creates private inheriting profile storage and pins a disposable executable during startup', { skip: !windows }, async t => {
  const session = await createWindowsSessionDirectory();
  t.after(() => rm(session, { recursive: true, force: true }));
  const profile = join(session, 'profile'), defaultDir = join(profile, 'Default');
  await mkdir(defaultDir, { recursive: true });
  const preferences = join(defaultDir, 'Preferences');
  await writeFile(preferences, '{}', { flag: 'wx' });
  const checked = await readWindowsFiles([{ path: session, operation: 'private-directory' },
    { path: profile, operation: 'private-directory' }, { path: defaultDir, operation: 'private-directory' },
    { path: preferences, operation: 'private-file', limit: 2 }]);
  assert.equal(checked.at(-1).toString(), '{}');

  const binary = join(session, 'cmd.exe'), bytes = await readFile(join(process.env.SystemRoot, 'System32/cmd.exe'));
  await writeFile(binary, bytes, { flag: 'wx' });
  const hash = await withWindowsProxyExecutable(binary, async () => {
    await assert.rejects(open(binary, 'r+'), error => ['EBUSY', 'EPERM', 'EACCES'].includes(error.code));
    await run(binary, ['/d', '/c', 'exit', '0'], { cwd: session, timeout: 3000, windowsHide: true });
  });
  assert.equal(hash, createHash('sha256').update(bytes).digest('hex'));
  const unlocked = await open(binary, 'r+');
  await unlocked.close();
});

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
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { win32 } from 'node:path';
import { createInterface } from 'node:readline';
import { windowsFileReader } from './windows-file-trust-source.mjs';

const denied = () => new Error('WINDOWS_FILE_TRUST_UNAVAILABLE');
const limits = { directory: 0, 'private-directory': 0, executable: 0, 'private-file': 98304, source: 262144, sha256: 1073741824 };
const definition = Buffer.from(windowsFileReader);
const definitionHash = createHash('sha256').update(definition).digest('hex');
const definitionFrame = definition.toString('base64') + '\n';
const command = `
$ErrorActionPreference = 'Stop'
try {
  $env:PSModulePath = [IO.Path]::Combine($PSHOME, 'Modules')
  # Windows PowerShell's in-box CodeDOM compiler uses temporary files. Check its scratch path before loading any compiled type.
  $temp = [IO.DirectoryInfo]::new([IO.Path]::GetTempPath())
  $drive = [IO.DriveInfo]::new($temp.Root.FullName)
  if ($drive.DriveType -notin @('Fixed','Removable','Ram')) { throw 'scratch' }
  $trusted = @([Security.Principal.WindowsIdentity]::GetCurrent().User.Value, 'S-1-5-18', 'S-1-5-32-544',
    'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464')
  $chain = [Collections.Generic.Stack[IO.DirectoryInfo]]::new()
  for ($d = $temp; $null -ne $d; $d = $d.Parent) { $chain.Push($d) }
  foreach ($d in $chain) {
    if (($d.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'scratch' }
    $sd = [Security.AccessControl.RawSecurityDescriptor]::new($d.GetAccessControl().GetSecurityDescriptorBinaryForm(), 0)
    if ($null -eq $sd.DiscretionaryAcl -or $sd.Owner.Value -notin $trusted) { throw 'scratch' }
    $leaf = $d.FullName -eq $temp.FullName
    $allowed = [Convert]::ToInt64('a01200a9',16)
    if (!$leaf) { $allowed = $allowed -bor 6 }
    foreach ($ace in $sd.DiscretionaryAcl) {
      $childOnly = ($ace.AceFlags -band [Security.AccessControl.AceFlags]::InheritOnly) -ne 0
      if ($ace.AceType -eq 'AccessDenied' -or ($childOnly -and !$leaf)) { continue }
      if ($ace.AceType -ne 'AccessAllowed' -or $ace.IsCallback) { throw 'scratch' }
      $sid = $ace.SecurityIdentifier.Value
      if ($sid -in $trusted -or $sid -eq 'S-1-3-4' -or ($childOnly -and $sid -eq 'S-1-3-0')) { continue }
      $mask = [int64]$ace.AccessMask -band 4294967295L
      if (($mask -band (-bnot $allowed)) -ne 0) { throw 'scratch' }
    }
  }
  $bytes = [Convert]::FromBase64String([Console]::ReadLine())
  $hash = [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash($bytes)).Replace('-', '')
  if ($hash -ne '${definitionHash}') { throw 'definition' }
  Add-Type -TypeDefinition ([Text.Encoding]::UTF8.GetString($bytes))
  $text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::ReadLine()))
  $requests = ConvertFrom-Json -InputObject $text
  $answers = New-Object 'System.Collections.Generic.List[string]'
  foreach ($r in $requests) { $answers.Add([HertzBeatLocalFile]::Read($r.path, $r.operation, $r.limit)) }
  [Console]::WriteLine((ConvertTo-Json -Compress -InputObject ([string[]]$answers.ToArray())))
} catch { exit 1 }
`;
const encodedCommand = Buffer.from(command, 'utf16le').toString('base64');

function localPath(path) {
  if (typeof path !== 'string' || path.length > 32767 || !/^[A-Za-z]:\\/.test(path) || win32.normalize(path) !== path) throw denied();
  const names = path.slice(3).split('\\');
  if (names.some(name => !name || /[<>:"/|?*\x00-\x1f]|[ .]$/.test(name)
      || /^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[1-9¹²³])(?:\.|$)/i.test(name))) throw denied();
  return path;
}

let systemDirectory;
function systemShell() {
  // The loaded OS DLL supplies the system directory independently of PATH and caller-provided environment.
  if (!systemDirectory) {
    const kernels = process.report.getReport().sharedObjects.filter(path => /\\(?:System32|SysWOW64)\\kernel32\.dll$/i.test(path));
    if (kernels.length !== 1) throw denied();
    systemDirectory = win32.dirname(localPath(kernels[0]));
  }
  return win32.join(systemDirectory, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

async function runChecks(input, start) {
  if (process.platform !== 'win32') throw denied();
  const shell = systemShell(), temporary = localPath(tmpdir());
  const finished = Promise.withResolvers();
  const child = execFile(shell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encodedCommand], {
    cwd: systemDirectory, windowsHide: true, timeout: 30000, maxBuffer: 4194304, encoding: 'utf8',
    env: { SystemRoot: win32.dirname(systemDirectory), windir: win32.dirname(systemDirectory), PATH: systemDirectory, TEMP: temporary, TMP: temporary },
  }, (error, output) => finished.resolve({ error, output }));
  child.stdin.once('error', () => child.kill());
  const request = definitionFrame + Buffer.from(JSON.stringify(input)).toString('base64') + '\n';
  let lines;
  try {
    let held;
    if (start) {
      lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
      const first = lines[Symbol.asyncIterator]().next();
      child.stdin.write(request);
      const frame = await first;
      if (frame.done || !/^[0-9a-f]{64}$/.test(frame.value)) throw denied();
      held = frame.value;
      await start();
      child.stdin.end('started\n');
    } else child.stdin.end(request);
    const { error, output } = await finished.promise;
    if (error) throw denied();
    const frames = output.trimEnd().split(/\r?\n/);
    if ((start && frames.shift() !== held) || frames.length !== 1) throw denied();
    let values;
    try { values = JSON.parse(frames[0]); } catch { throw denied(); }
    if (!Array.isArray(values) || values.length !== input.length || (start && values[0] !== held)) throw denied();
    return values;
  } catch (error) {
    child.kill();
    throw error;
  } finally {
    lines?.close();
    await finished.promise;
  }
}

export async function withWindowsProxyExecutable(path, start) {
  localPath(path);
  if (win32.extname(path).toLowerCase() !== '.exe' || typeof start !== 'function') throw denied();
  const [hash] = await runChecks([{ path, operation: 'proxy-digest', limit: 67_108_864 }], start);
  return hash;
}

export async function createWindowsSessionDirectory() {
  const directory = win32.join(localPath(tmpdir()), 'hb-browser-' + randomUUID());
  const [result] = await runChecks([{ path: directory, operation: 'session-directory', limit: 0 }]);
  if (result !== 'OK') throw denied();
  return directory;
}

export async function readWindowsFiles(requests) {
  try {
    if (process.platform !== 'win32' || !Array.isArray(requests) || !requests.length || requests.length > 8) throw denied();
    const input = requests.map(({ path, operation, limit = 0 }) => {
      localPath(path);
      if (typeof operation !== 'string' || !Object.hasOwn(limits, operation) || !Number.isSafeInteger(limit) || limit < 0 || limit > limits[operation]
          || (operation === 'executable' && win32.extname(path).toLowerCase() !== '.exe')) throw denied();
      return { path, operation, limit };
    });
    const values = await runChecks(input);
    return values.map((value, i) => {
      const { operation, limit } = input[i];
      if (typeof value !== 'string') throw denied();
      if (operation === 'source' || operation === 'private-file') {
        if (value.length > 4 * Math.ceil(limit / 3)) throw denied();
        const bytes = Buffer.from(value, 'base64');
        if (bytes.length > limit || bytes.toString('base64') !== value) throw denied();
        return bytes;
      }
      if (operation === 'sha256') {
        if (!/^[0-9a-f]{64}$/.test(value)) throw denied();
        return value;
      }
      if (value !== 'OK') throw denied();
    });
  } catch { throw denied(); }
}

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
import { spawn } from 'node:child_process';
import { closeSync, fstatSync } from 'node:fs';
import { lstat, readFile, realpath, writeFile } from 'node:fs/promises';
import { Agent, request } from 'node:http';
import { connect, createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { privatePath } from './browser-egress.mjs';
import { verifyTargetGateProvision, targetGateProvisioningDescriptor, mergeTargetGateBrowserArguments } from './target-gate-artifact.mjs';

const quote = (value) => `'${String(value).replaceAll("'", "'\\''")}'`;
const children = [];
const nativeReplies = new Map();
let nativeControl;
let nativeRootDeadline = 0;

function nativeRequest(command) {
  if (!nativeControl || stopping) return Promise.reject(new Error());
  if (command.type === 'apply') {
    const expiry = command.policy?.binding?.expiresAt;
    if (!Number.isSafeInteger(expiry)) return Promise.reject(new Error());
    nativeRootDeadline = Math.min(nativeRootDeadline, expiry);
  }
  const remaining = nativeRootDeadline - Date.now();
  if (!Number.isSafeInteger(nativeRootDeadline) || remaining <= 0) return Promise.reject(new Error());
  const timeout = Math.min(command.type === 'inspect' ? 5000 : 3000, remaining);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      nativeReplies.delete(command.id);
      try { control?.write('STAGE:RELAY_NATIVE_TIMEOUT\n'); } catch { /* Preserve shutdown even if diagnostics cannot be sent. */ }
      reject(new Error()); void finish();
    }, timeout);
    nativeReplies.set(command.id, { resolve, reject, timer });
    nativeControl.write(`${JSON.stringify(command)}\n`);
  });
}
let control,
  stopping = false,
  cleanup;

async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const closed = once(child, 'close').catch(() => {});
  child.kill('SIGTERM');
  await Promise.race([closed, delay(100)]);
  if (child.exitCode === null && child.signalCode === null) {
    child.kill('SIGKILL');
    await Promise.race([closed, delay(100)]);
  }
}

function finish(code = 1) {
  if (cleanup) return cleanup;
  stopping = true;
  for (const pending of nativeReplies.values()) { clearTimeout(pending.timer); pending.reject(new Error()); }
  nativeReplies.clear();
  cleanup = (async () => {
    await Promise.all(children.map(stop));
    control?.end('CLOSED\n');
    await delay(10);
    process.exit(code);
  })();
  return cleanup;
}
for (const event of ['SIGTERM', 'SIGINT', 'SIGHUP'])
  process.on(event, () => {
    void finish(0);
  });

function start(tool, args, stdio = ['ignore', 'ignore', 'ignore']) {
  if (stopping) throw new Error();
  const child = spawn(tool, args, {
    stdio,
    env: { PATH: '/usr/bin:/bin', LANG: process.env.LANG || 'C.UTF-8' },
  });
  child.on('error', () => {
    void finish();
  });
  children.push(child);
  return child;
}

async function freePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function proxyReady(port) {
  const agent = new Agent({ keepAlive: false });
  try {
    return await new Promise((resolve) => {
      const req = request(
        {
          host: '127.0.0.1',
          port,
          method: 'GET',
          path: 'http://127.0.0.1:1/egress-check',
          agent,
          headers: { Host: '127.0.0.1:1', Connection: 'close' },
          timeout: 200,
        },
        (response) => {
          const valid =
            response.statusCode === 403 && response.headers['x-hertzbeat-target-protocol'] === 'managed-target-v1';
          response.resume();
          response.once('end', () => resolve(valid));
        },
      );
      req.once('timeout', () => {
        req.destroy();
        resolve(false);
      });
      req.once('error', () => resolve(false));
      req.end();
    });
  } finally {
    agent.destroy();
  }
}

async function bootstrap(config, port) {
  const root = join(config.directory, 'root');
  const lines = [
    'set -eu',
    `${quote(config.tools.mount)} --make-rprivate /`,
    `${quote(config.tools.mount)} -t tmpfs -o mode=755,nosuid tmpfs ${quote(root)}`,
  ];
  const phase = (name) => lines.push(`printf 'STAGE:${name}\\n' >&5`);
  const command = (tool, ...args) => `${quote(tool)} ${args.map(quote).join(' ')} 3>&- 4>&- 5>&-`;
  const mkdir = (path) => lines.push(command('/usr/bin/mkdir', '-p', root + path));
  const bind = (source, target, readOnly = true, directory = true) => {
    mkdir(dirname(target));
    if (directory) mkdir(target);
    else lines.push(command('/usr/bin/touch', root + target));
    lines.push(command(config.tools.mount, '--bind', source, root + target));
    if (readOnly) lines.push(command(config.tools.mount, '-o', 'remount,bind,ro', root + target));
  };
  phase('ROOT');
  bind('/usr', '/usr');
  for (const path of ['/usr/local', '/usr/src']) {
    try {
      await lstat(path);
      lines.push(
        command(config.tools.mount, '-t', 'tmpfs', '-o', 'mode=555,ro,nosuid,nodev', 'tmpfs', root + path),
      );
    } catch {
      /* No optional local software tree to hide. */
    }
  }
  for (const name of ['bin', 'sbin', 'lib', 'lib64']) {
    try {
      await lstat('/' + name);
      lines.push(command('/usr/bin/ln', '-s', 'usr/' + name, root + '/' + name));
    } catch {
      /* The interpreter path must exist on the admitted Linux layout. */
    }
  }
  for (const path of ['/etc/fonts', '/etc/ssl/certs', '/etc/pki/tls/certs', '/etc/pki/ca-trust/extracted']) {
    try {
      await lstat(path);
      bind(await realpath(path), path);
    } catch {
      /* Optional OS trust/font directory. */
    }
  }
  for (const path of ['/etc/ld.so.cache', '/etc/localtime', '/etc/ssl/cert.pem', '/etc/pki/tls/cert.pem']) {
    try {
      await lstat(path);
      bind(await realpath(path), path, true, false);
    } catch {
      /* Optional platform file. */
    }
  }
  phase('PRIVATE_FS');
  for (const path of ['/tmp', '/home/browser', '/work']) {
    mkdir(path);
    lines.push(
      command(
        config.tools.mount,
        '-t',
        'tmpfs',
        '-o',
        path === '/tmp' ? 'size=128m,mode=1777,nosuid,nodev' : 'size=64m,mode=700,nosuid,nodev',
        'tmpfs',
        root + path,
      ),
    );
  }
  mkdir('/run/hb');
  mkdir('/run/mount');
  mkdir('/run/user/browser');
  mkdir('/etc');
  mkdir('/dev');
  mkdir('/proc');
  lines.push(command('/usr/bin/ln', '-s', '/proc/self/mounts', root + '/etc/mtab'));
  lines.push(
    `printf %s ${quote(`browser:x:${process.getuid()}:${process.getgid()}:Browser:/home/browser:/bin/sh\n`)} > ${quote(root + '/etc/passwd')}`,
    `printf %s ${quote(`browser:x:${process.getgid()}:\n`)} > ${quote(root + '/etc/group')}`,
    `printf %s ${quote('127.0.0.1 localhost\n::1 localhost\n')} > ${quote(root + '/etc/hosts')}`,
    `printf %s ${quote('hosts: files dns\n')} > ${quote(root + '/etc/nsswitch.conf')}`,
    `printf %s ${quote('nameserver 127.0.0.1\noptions timeout:1 attempts:1\n')} > ${quote(root + '/etc/resolv.conf')}`,
  );
  for (const name of ['null', 'zero', 'random', 'urandom'])
    bind('/dev/' + name, '/dev/' + name, false, false);
  mkdir('/dev/shm');
  lines.push(
    command(
      config.tools.mount,
      '-t',
      'tmpfs',
      '-o',
      'size=64m,mode=1777,nosuid,nodev',
      'tmpfs',
      root + '/dev/shm',
    ),
  );
  lines.push(command('/usr/bin/ln', '-s', '/proc/self/fd', root + '/dev/fd'));
  // Chromium must write its child uid/gid maps; this proc contains only the private PID namespace.
  lines.push(command(config.tools.mount, '-t', 'proc', '-o', 'nosuid,nodev,noexec', 'proc', root + '/proc'));
  phase('BROWSER_BIND');
  // A configurable executable may live beside other scopes; expose only known Chromium assets, never its whole parent.
  bind(config.chromium, '/opt/hb-browser/' + config.chromium.split('/').at(-1), true, false);
  for (const name of [
    'chrome_crashpad_handler',
    'chrome-sandbox',
    'icudtl.dat',
    'resources.pak',
    'chrome_100_percent.pak',
    'chrome_200_percent.pak',
    'v8_context_snapshot.bin',
    'snapshot_blob.bin',
    'libEGL.so',
    'libGLESv2.so',
    'libvulkan.so.1',
    'libvk_swiftshader.so',
    'vk_swiftshader_icd.json',
    'locales',
  ]) {
    const path = join(dirname(config.chromium), name);
    try {
      const info = await lstat(path);
      if (info.isFile() || (name === 'locales' && info.isDirectory()))
        bind(path, '/opt/hb-browser/' + name, true, info.isDirectory());
    } catch {
      /* Optional assets vary by the operator's supported Chromium distribution. */
    }
  }
  mkdir('/home/browser/profile');
  lines.push(command(config.tools.mount, '-t', 'tmpfs', '-o', targetGateProvisioningDescriptor.profile.options,
    'tmpfs', root + targetGateProvisioningDescriptor.profile.path));
  bind(config.targetGate.packedPath, '/opt/hb-target-gate/target-gate.crx', true, false);
  bind(config.targetGate.sourceDirectory, '/opt/hb-target-gate/source');
  bind(config.targetGate.externalDirectory, '/home/browser/profile/External Extensions');
  bind(join(config.directory, 'proxy.sock'), '/run/hb/proxy.sock', true, false);
  bind(config.policyDirectory, '/etc/chromium/policies/managed');
  bind(config.policyDirectory, '/etc/opt/chrome/policies/managed');
  if (config.display) {
    bind(
      `/tmp/.X11-unix/X${config.display.slice(1)}`,
      `/tmp/.X11-unix/X${config.display.slice(1)}`,
      true,
      false,
    );
    bind(config.xauthority, '/run/hb/Xauthority', true, false);
  }
  phase('NETWORK');
  lines.push(command(config.tools.ip, 'link', 'set', 'lo', 'up'));
  // A chroot would prevent Chromium creating its own user namespace. Pivot the private mount namespace instead.
  mkdir('/.oldroot');
  phase('PIVOT');
  lines.push(`cd ${quote(root)}`, command(config.tools.pivot_root, '.', '.oldroot'));
  const pivotEnd = lines.length;
  phase('DETACH');
  lines.push(
    command(config.tools.umount, '--no-mtab', '--internal-only', '--no-canonicalize', '-l', '/.oldroot'),
    command('/usr/bin/rmdir', '/.oldroot'),
  );
  phase('ROOT_READONLY');
  lines.push(command(config.tools.mount, '-o', 'remount,ro', '/'));
  // The relay and Chromium see the same minimal filesystem; no background process retains CDP descriptors.
  const dropped = [
    config.tools.setpriv,
    '--bounding-set=-all',
    '--inh-caps=-all',
    '--ambient-caps=-all',
    '--no-new-privs',
    '--pdeathsig',
    'KILL',
  ];
  lines.push(
    `${dropped.map(quote).join(' ')} ${quote(config.tools.socat)} ${quote(`TCP4-LISTEN:${port},bind=127.0.0.1,reuseaddr,fork`)} UNIX-CONNECT:/run/hb/proxy.sock 0</dev/null 1>/dev/null 2>/dev/null 3>&- 4>&- 5>&- &`,
  );
  lines.push(
    `export HOME=/home/browser TMPDIR=/tmp TMP=/tmp TEMP=/tmp PATH=/usr/bin:/bin XDG_CONFIG_HOME=/home/browser/.config XDG_CACHE_HOME=/home/browser/.cache XDG_DATA_HOME=/home/browser/.local/share XDG_RUNTIME_DIR=/run/user/browser`,
  );
  if (config.display) lines.push(`export DISPLAY=${quote(config.display)} XAUTHORITY=/run/hb/Xauthority`);
  phase('EXEC');
  lines.push(
    'unset DBUS_SESSION_BUS_ADDRESS HTTP_PROXY HTTPS_PROXY ALL_PROXY NO_PROXY http_proxy https_proxy all_proxy no_proxy',
    'cd /work',
    'printf "READY\\n" >&5',
    'exec 5>&-',
    `exec ${dropped.map(quote).join(' ')} ${quote('/opt/hb-browser/' + config.chromium.split('/').at(-1))} "$@"`,
  );
  // Adopt the new mount-namespace root explicitly before resolving absolute paths in the continuation.
  const continuation = ['set -eu', 'cd /', ...lines.splice(pivotEnd)].join('\n');
  lines.push(
    `exec ${quote(config.tools.chroot)} . ${quote(config.tools.sh)} -c ${quote(continuation)} hb-egress-root "$@"`,
  );
  const path = join(config.directory, 'bootstrap.sh');
  await writeFile(path, lines.join('\n') + '\n', { mode: 0o600, flag: 'wx' });
  return path;
}

try {
  const configPath = process.env.HERTZBEAT_BROWSER_EGRESS_CONFIG;
  await privatePath(configPath, false);
  const text = await readFile(configPath, 'utf8');
  if (text.length > 131072) throw new Error();
  const config = JSON.parse(text);
  nativeRootDeadline = config.targetPolicy?.binding?.expiresAt;
  if (!Number.isSafeInteger(nativeRootDeadline) || nativeRootDeadline <= Date.now()) throw new Error();
  await privatePath(config.directory, true);
  if (
    config.version !== 3 ||
    dirname(configPath) !== config.directory ||
    config.control !== join(config.directory, 'control.sock') ||
    !/^[a-f0-9]{64}$/.test(config.nonce)
  )
    throw new Error();
  await verifyTargetGateProvision(config.directory, config.targetGate);
  const args = process.argv.slice(2);
  if (
    args.length > 128 ||
    args.some((arg) => arg.length > 16384 || /[\r\n\0]/.test(arg)) ||
    !args.includes('--remote-debugging-pipe') ||
    args.some((arg) =>
      /^--(?:no-sandbox|disable-setuid-sandbox|disable-web-security|remote-debugging-port)(?:=|$)/.test(arg),
    )
  )
    throw new Error();
  const profiles = args.filter((arg) => arg.startsWith('--user-data-dir='));
  if (profiles.length !== 1) throw new Error();
  const profile = profiles[0].slice('--user-data-dir='.length);
  await privatePath(profile, true);
  if (profile !== config.targetGate.profilePlaceholder) throw new Error();
  for (const fd of [3, 4]) if (!fstatSync(fd).isFIFO() && !fstatSync(fd).isSocket()) throw new Error();
  control = connect(config.control);
  control.on('error', () => {
    void finish();
  });
  control.on('close', () => {
    if (!stopping) void finish();
  });
  await once(control, 'connect');
  let input = '';
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error()), 1000);
    let granted = false;
    control.on('data', (chunk) => {
      input += chunk;
      if (input.length > 196608) {
        reject(new Error());
        void finish();
        return;
      }
      let end;
      while ((end = input.indexOf('\n')) >= 0) {
        const line = input.slice(0, end);
        input = input.slice(end + 1);
        if (!granted && line === 'GO') {
          granted = true;
          clearTimeout(timer);
          resolve();
        } else if (line === 'STOP') {
          clearTimeout(timer);
          reject(new Error());
          void finish(0);
        } else if (granted && line.startsWith('{')) {
          try {
            const message = JSON.parse(line);
            if (message.type !== 'TARGET_COMMAND' || !message.command || typeof message.command.id !== 'string') throw new Error();
            void nativeRequest(message.command).then(reply => control.write(`${JSON.stringify({ ...reply, kind: 'TARGET_REPLY' })}\n`), () => { void finish(); });
          } catch { reject(new Error()); void finish(); }
        } else {
          clearTimeout(timer);
          reject(new Error());
          void finish();
        }
      }
    });
    control.write(config.nonce + '\n');
  });
  control.write('STAGE:PROXY\n');
  const port = await freePort();
  const drop = [config.tools.setpriv, '--no-new-privs', '--pdeathsig', 'KILL'];
  const proxyArgs = [
    ...drop.slice(1),
    config.tools.smokescreen,
    '--listen-port',
    String(port),
    '--control-fd',
    '3',
  ];
  const proxy = start(drop[0], proxyArgs, ['ignore', 'ignore', 'ignore', 'pipe']);
  nativeControl = proxy.stdio[3];
  nativeControl.on('error', () => { void finish(); });
  nativeControl.on('close', () => { if (!stopping) void finish(); });
  let nativeBuffer = '';
  nativeControl.on('data', chunk => {
    nativeBuffer += chunk;
    if (nativeBuffer.length > 196608) { void finish(); return; }
    let end;
    while ((end = nativeBuffer.indexOf('\n')) >= 0) {
      const line = nativeBuffer.slice(0, end);
      nativeBuffer = nativeBuffer.slice(end + 1);
      try {
        const reply = JSON.parse(line), pending = nativeReplies.get(reply.id);
        if (!pending || reply.protocol !== 'managed-target-v1') throw new Error();
        clearTimeout(pending.timer);
        nativeReplies.delete(reply.id);
        if (reply.error) pending.reject(new Error());
        else pending.resolve(reply);
      } catch { void finish(); return; }
    }
  });
  const nativeReady = await nativeRequest({ id: randomUUID(), type: 'apply', policy: config.targetPolicy,
    resolverAddress: config.resolverAddress, expectedRevision: '0' });
  control.write(`${JSON.stringify({ ...nativeReady, kind: 'TARGET_READY' })}\n`);
  const deadline = Date.now() + 2000;
  while (!(await proxyReady(port))) {
    if (Date.now() >= deadline || proxy.exitCode !== null || !proxy.pid) throw new Error();
    await delay(30);
  }
  proxy.once('exit', () => {
    if (!stopping) void finish();
  });
  control.write('STAGE:OUTSIDE_RELAY\n');
  const relay = start(drop[0], [
    ...drop.slice(1),
    config.tools.socat,
    `UNIX-LISTEN:${join(config.directory, 'proxy.sock')},fork,mode=600`,
    `TCP4:127.0.0.1:${port}`,
  ]);
  const socketDeadline = Date.now() + 1000;
  while (
    !(await lstat(join(config.directory, 'proxy.sock')).then(
      (info) => info.isSocket(),
      () => false,
    ))
  ) {
    if (Date.now() >= socketDeadline || relay.exitCode !== null) throw new Error();
    await delay(10);
  }
  relay.once('exit', () => {
    if (!stopping) void finish();
  });
  const script = await bootstrap(config, port);
  control.write('STAGE:NAMESPACE\n');
  const browserArgs = args.filter(
    (arg) => !arg.startsWith('--user-data-dir=') && !arg.startsWith('--proxy-'),
  );
  browserArgs.push(
    '--user-data-dir=/home/browser/profile',
    `--proxy-server=http://127.0.0.1:${port}`,
    '--proxy-bypass-list=<-loopback>',
  );
  const mergedBrowserArgs = mergeTargetGateBrowserArguments(browserArgs);
  control.write(`${JSON.stringify({ kind: 'TARGET_LAUNCH_FEATURES', features: {
    before: browserArgs.find(value => value.startsWith('--disable-features=')),
    after: mergedBrowserArgs.find(value => value.startsWith('--disable-features=')),
  } })}\n`);
  const child = start(
    drop[0],
    [
      ...drop.slice(1),
      config.tools.unshare,
      '--user',
      '--map-current-user',
      '--mount',
      '--net',
      '--ipc',
      '--pid',
      '--fork',
      '--kill-child=KILL',
      '--mount-proc',
      '--propagation',
      'private',
      '--keep-caps',
      config.tools.sh,
      script,
      ...mergedBrowserArgs,
    ],
    ['ignore', 'ignore', 'ignore', 3, 4, 'pipe'],
  );
  closeSync(3);
  closeSync(4);
  let ready = '';
  child.stdio[5].on('data', (chunk) => {
    ready += chunk;
    let end;
    while ((end = ready.indexOf('\n')) >= 0) {
      const line = ready.slice(0, end);
      ready = ready.slice(end + 1);
      if (line === 'READY' || /^STAGE:[A-Z_]{1,32}$/.test(line)) control.write(line + '\n');
      else void finish();
    }
    if (ready.length > 64) void finish();
  });
  child.once('exit', (code) => {
    void finish(code ?? 1);
  });
} catch {
  process.stderr.write('BROWSER_EGRESS_LAUNCH_FAILED\n');
  await finish();
}

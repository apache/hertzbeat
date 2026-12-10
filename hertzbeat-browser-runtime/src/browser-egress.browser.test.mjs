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
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { connect } from 'node:net';
import {
  access,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { chromium } from 'playwright';
import { browserLaunchOptions } from './browser-launch.mjs';
import { browserEgressPolicies, prepareBrowserEgress } from './browser-egress.mjs';
import { NekoDesktop } from './neko-desktop.mjs';
import { runRuntimeProbe } from './runtime-probe.mjs';
const enabled = process.platform === 'linux' && process.env.HERTZBEAT_BROWSER_EGRESS_TESTS === '1';
const exec = promisify(execFile);

test(
  'close during an unauthenticated private startup connection does not wait for its idle timer',
  { skip: !enabled },
  async () => {
    const owner = await prepareBrowserEgress(
      { ...process.env, HERTZBEAT_BROWSER_EGRESS_MODE: 'namespace' },
      { probeOnly: true },
    );
    const directory = dirname(owner.launchOptions.env.HERTZBEAT_BROWSER_EGRESS_CONFIG);
    const socket = connect(join(directory, 'control.sock'));
    socket.on('error', () => {});
    try {
      await once(socket, 'connect');
      const started = Date.now();
      await owner.close();
      assert(Date.now() - started < 500);
      await assert.rejects(access(join(directory, 'config.json')), { code: 'ENOENT' });
    } finally {
      socket.destroy();
      await owner.close();
    }
  },
);
async function identity(pid) {
  try {
    const [stat, status, comm] = await Promise.all(
      ['stat', 'status', 'comm'].map((name) => readFile(`/proc/${pid}/${name}`, 'utf8')),
    );
    const fields = stat
      .slice(stat.lastIndexOf(')') + 1)
      .trim()
      .split(/\s+/);
    return { pid: Number(pid), start: fields[19], state: fields[0], status, comm: comm.trim() };
  } catch {
    return undefined;
  }
}
async function children(pid) {
  return (await readFile(`/proc/${pid}/task/${pid}/children`, 'utf8').catch(() => ''))
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}
async function descendants(pid) {
  const found = [];
  for (const child of await children(pid)) {
    const item = await identity(child);
    if (item) found.push(item, ...(await descendants(child)));
  }
  return found;
}
async function withFixture(action) {
  const directory = await mkdtemp(join(tmpdir(), 'hb-egress-fixture-')),
    policyDirectory = join(directory, 'policy');
  await mkdir(policyDirectory, { mode: 0o700 });
  const environment = { ...process.env, HERTZBEAT_BROWSER_EGRESS_MODE: 'namespace' };
  let desktop, egress, browser;
  try {
    // Stronger test-only proxy denies public background traffic; target HTML uses PW fulfillment.
    const proxy = join(directory, 'smokescreen-test');
    await writeFile(
      proxy,
      `#!/bin/sh\nexec '${environment.HERTZBEAT_BROWSER_SMOKESCREEN_BINARY.replaceAll("'", "'\\''")}' "$@" --deny-range 0.0.0.0/0 --deny-range ::/0\n`,
      { mode: 0o700 },
    );
    environment.HERTZBEAT_BROWSER_SMOKESCREEN_BINARY = proxy;
    await writeFile(join(directory, 'foreign-scope-canary'), 'owned outside-browser fixture', {
      mode: 0o600,
    });
    await writeFile(
      join(policyDirectory, 'policy.json'),
      JSON.stringify({
        ...browserEgressPolicies,
        URLAllowlist: [...browserEgressPolicies.URLAllowlist, 'http://.fixture.invalid:80'],
      }),
      { mode: 0o600 },
    );
    desktop = await NekoDesktop.open(environment);
    egress = await prepareBrowserEgress(environment, { desktop, policyDirectory });
    assert.equal(egress.capability.status, 'UNVERIFIED');
    try {
      browser = await chromium.launch({
        ...browserLaunchOptions(environment, desktop, egress),
        timeout: 8000,
      });
    } catch {
      assert.fail(egress.diagnosticCode);
    }
    const verified = await egress.verifyBrowser(browser);
    assert.equal(verified.status, 'VERIFIED');
    assert.match(verified.networkPolicyFingerprint, /^[a-f0-9]{64}$/);
    const context = await browser.newContext({ viewport: null, serviceWorkers: 'block' }),
      page = await context.newPage();
    await page.route('http://fixture.invalid/', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<title>Owned namespace fixture</title><main><label>Owned input<input id="owned"></label></main>',
      }),
    );
    await page.goto('http://fixture.invalid/', { timeout: 3000 });
    const ownerDirectory = dirname(egress.launchOptions.env.HERTZBEAT_BROWSER_EGRESS_CONFIG);
    await action({ directory, policyDirectory, desktop, egress, browser, context, page, ownerDirectory });
  } finally {
    await Promise.allSettled([browser?.close(), egress?.close(), desktop?.close()]);
    await rm(directory, { recursive: true, force: true });
  }
}
test(
  'outside worker controls the same sandboxed Page over CDP through the private Neko X display',
  { skip: !enabled },
  async () => {
    await withFixture(async ({ desktop, egress, browser, context, page, ownerDirectory }) => {
      await page.locator('#owned').fill('owned-input');
      const first = await desktop.take();
      assert.equal(first.provider, 'neko');
      assert((await page.screenshot()).length > 1000);
      await desktop.release();
      assert.equal(context, page.context());
      assert.equal(browser, context.browser());
      assert.equal(await page.locator('#owned').inputValue(), 'owned-input');
      const second = await desktop.take();
      assert.notEqual(second.sessionId, first.sessionId);
      await desktop.release();
      assert.equal((await egress.verifyBrowser(browser)).generation, egress.capability.generation);
      assert.equal(await page.title(), 'Owned namespace fixture');
      await browser.close();
      assert.equal(egress.capability.status, 'UNVERIFIED');
      await egress.close();
      await assert.rejects(access(join(ownerDirectory, 'config.json')), { code: 'ENOENT' });
    });
  },
);
test(
  'private root, relay roots, proc, policy and single X socket exclude other scopes',
  { skip: !enabled },
  async () => {
    await withFixture(async ({ desktop, egress, browser, directory, ownerDirectory }) => {
      const own = await descendants(process.pid),
        ns = (item) =>
          item.status
            .match(/^NSpid:\s+(.+)$/m)?.[1]
            .trim()
            .split(/\s+/) ?? [];
      const candidates = own
        .filter((item) => item.comm === 'chromium' && ns(item).at(-1) === '1')
        .sort((a, b) => ns(a).length - ns(b).length);
      assert(candidates.length);
      const main = candidates[0],
        root = `/proc/${main.pid}/root`;
      for (const field of ['CapEff', 'CapBnd'])
        assert.equal(main.status.match(new RegExp(`^${field}:\\s*(\\S+)`, 'm'))?.[1], '0000000000000000');
      assert.equal(main.status.match(/^NoNewPrivs:\s*(\S+)/m)?.[1], '1');
      assert.equal(Number(main.status.match(/^Uid:\s+(\d+)/m)?.[1]), process.getuid());
      assert.notEqual(await readlink(`/proc/${main.pid}/ns/net`), await readlink('/proc/self/ns/net'));
      assert.notEqual(await readlink(`/proc/${main.pid}/ns/ipc`), await readlink('/proc/self/ns/ipc'));
      const devices = (await readFile(`/proc/${main.pid}/net/dev`, 'utf8'))
        .split('\n')
        .slice(2)
        .filter((line) => line.includes(':'))
        .map((line) => line.split(':')[0].trim());
      assert.deepEqual(devices, ['lo']);
      for (const path of ['/.oldroot', directory, ownerDirectory, `/proc/${process.pid}`])
        await assert.rejects(access(root + path), { code: 'ENOENT' });
      assert.deepEqual((await readdir(root + '/run')).sort(), ['hb', 'mount', 'user']);
      assert.deepEqual(await readdir(root + '/tmp/.X11-unix'), ['X' + desktop.display.slice(1)]);
      assert.deepEqual((await readdir(root + '/run/hb')).sort(), ['Xauthority', 'proxy.sock']);
      assert((await lstat(root + '/run/hb/Xauthority')).isFile());
      const mounts = (await readFile(root + '/proc/1/mountinfo', 'utf8'))
        .trim()
        .split('\n')
        .map((line) => line.split(' '));
      for (const target of [
        '/',
        '/usr',
        '/opt/hb-browser/chromium',
        '/etc/chromium/policies/managed',
        '/run/hb/proxy.sock',
      ])
        assert(
          mounts.some((fields) => fields[4] === target && fields[5].split(',').includes('ro')),
          target,
        );
      await assert.rejects(writeFile(root + '/etc/chromium/policies/managed/blocked-write-proof', 'owned'), {
        code: 'EROFS',
      });
      await assert.rejects(rename(root + '/etc/chromium/policies', root + '/etc/chromium/renamed-policies'), {
        code: 'EROFS',
      });
      for (const pid of (await readdir(root + '/proc')).filter((name) => /^\d+$/.test(name))) {
        const comm = (await readFile(root + `/proc/${pid}/comm`, 'utf8').catch(() => '')).trim();
        assert(!['node', 'neko', 'Xvfb'].includes(comm), 'outside processes must be invisible');
        if (comm.startsWith('socat')) {
          await assert.rejects(access(root + `/proc/${pid}/root` + directory), { code: 'ENOENT' });
          await assert.rejects(access(root + `/proc/${pid}/cwd/.oldroot`), { code: 'ENOENT' });
        }
      }
      for (const fd of await readdir(`/proc/${main.pid}/fd`)) {
        const link = await readlink(`/proc/${main.pid}/fd/${fd}`).catch(() => '');
        assert(
          !link.includes('/.oldroot') && !link.includes(ownerDirectory),
          'no old-root descriptor survives exec',
        );
      }
      assert.equal((await egress.verifyBrowser(browser)).status, 'VERIFIED');
    });
  },
);
test(
  'hard kill of the owned executable wrapper reaps its broker, proxy, relays and browser',
  { skip: !enabled },
  async () => {
    await withFixture(async ({ egress, browser }) => {
      const direct = (await Promise.all((await children(process.pid)).map(identity))).filter(Boolean),
        launchers = direct.filter((item) => item.comm === 'unshare');
      assert.equal(launchers.length, 1);
      const launcher = launchers[0],
        owned = [launcher, ...(await descendants(launcher.pid))];
      assert(owned.some((item) => item.comm.startsWith('smokescreen')));
      assert(owned.some((item) => item.comm.startsWith('socat')));
      const disconnected = once(browser, 'disconnected');
      process.kill(launcher.pid, 'SIGKILL');
      await Promise.race([
        disconnected,
        delay(2000).then(() => {
          throw new Error('OWNED_BROWSER_DID_NOT_STOP');
        }),
      ]);
      const deadline = Date.now() + 2000;
      let active;
      do {
        active = (await Promise.all(owned.map((item) => identity(item.pid)))).filter(
          (item) => item && owned.some((before) => before.pid === item.pid && before.start === item.start),
        );
        if (active.length) await delay(20);
      } while (active.length && Date.now() < deadline);
      if (active.length) {
        // Failure cleanup uses pidfds and birth checks, never process-name matching.
        await exec(
          'python3',
          [
            '-c',
            'import json,os,signal,sys\nfor item in json.loads(sys.argv[1]):\n try:\n  fd=os.pidfd_open(item["pid"]);stat=open("/proc/%s/stat"%item["pid"]).read();birth=stat[stat.rfind(")")+1:].split()[19]\n  if birth==item["start"]:signal.pidfd_send_signal(fd,signal.SIGKILL)\n  os.close(fd)\n except (ProcessLookupError,FileNotFoundError):pass',
            JSON.stringify(active.map(({ pid, start }) => ({ pid, start }))),
          ],
          { timeout: 2000 },
        );
      }
      assert.equal(active.length, 0, 'no owned process or zombie remains after namespace-owner death');
      assert.equal(egress.capability.status, 'UNVERIFIED');
    });
  },
);

test(
  'namespace doctor proves real launch and cleanup without exposing its private owner',
  { skip: !enabled },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), 'hb-egress-doctor-test-'));
    try {
      const proxy = join(directory, 'smokescreen-test');
      await writeFile(
        proxy,
        `#!/bin/sh\nexec '${process.env.HERTZBEAT_BROWSER_SMOKESCREEN_BINARY.replaceAll("'", "'\\''")}' "$@" --deny-range 0.0.0.0/0 --deny-range ::/0\n`,
        { mode: 0o700 },
      );
      const environment = {
        ...process.env,
        HERTZBEAT_BROWSER_RECORDING_EGRESS_MODE: 'namespace',
        HERTZBEAT_BROWSER_SMOKESCREEN_BINARY: proxy,
      };
      delete environment.HERTZBEAT_BROWSER_EGRESS_MODE;
      let owner;
      const result = await runRuntimeProbe(environment, {
        egress: (value) => {
          owner = value;
        },
      });
      assert.equal(result.status, 'READY');
      assert.equal(result.egressMode, 'namespace');
      assert.equal(result.egressReady, true);
      assert.equal(result.egressStopped, true);
      assert.equal(result.desktopReady, true);
      assert.equal(result.desktopStopped, true);
      assert.equal(result.cleanupStatus, 'COMPLETE');
      assert.equal(owner.capability.status, 'UNVERIFIED');
      const json = JSON.stringify(result);
      for (const key of ['token', 'password', 'nonce', 'generation', 'networkPolicyFingerprint', directory])
        assert(!json.includes(key));
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
);

for (const mode of ['cancel', 'timeout'])
  test(
    `${mode} during proxy startup closes the unverified owner and all owned resources`,
    { skip: !enabled },
    async () => {
      const directory = await mkdtemp(join(tmpdir(), 'hb-egress-startup-test-'));
      let owner, browser;
      try {
        const proxy = join(directory, 'delayed-proxy');
        await writeFile(proxy, '#!/bin/sh\nexec /usr/bin/sleep 30\n', { mode: 0o700 });
        const environment = {
          ...process.env,
          HERTZBEAT_BROWSER_EGRESS_MODE: 'namespace',
          HERTZBEAT_BROWSER_SMOKESCREEN_BINARY: proxy,
        };
        owner = await prepareBrowserEgress(environment, { probeOnly: true });
        const ownerDirectory = dirname(owner.launchOptions.env.HERTZBEAT_BROWSER_EGRESS_CONFIG);
        const launching = chromium.launch({
          ...browserLaunchOptions(environment, undefined, owner),
          timeout: mode === 'timeout' ? 600 : 5000,
        });
        launching.then(
          (value) => {
            browser = value;
          },
          () => {},
        );
        let owned = [],
          pending;
        const started = Date.now();
        do {
          pending = await descendants(process.pid);
          if (pending.some((item) => item.comm === 'sleep')) {
            owned = pending;
            break;
          }
          await delay(10);
        } while (Date.now() - started < 500);
        assert(
          owned.some((item) => item.comm === 'sleep'),
          'the owned delayed provider actually started',
        );
        if (mode === 'cancel') await owner.close();
        await assert.rejects(launching);
        await owner.close();
        assert.equal(owner.capability.status, 'UNVERIFIED');
        await assert.rejects(access(join(ownerDirectory, 'config.json')), { code: 'ENOENT' });
        const deadline = Date.now() + 2000;
        let active;
        do {
          active = (await Promise.all(owned.map((item) => identity(item.pid)))).filter(
            (item) => item && owned.some((before) => before.pid === item.pid && before.start === item.start),
          );
          if (active.length) await delay(20);
        } while (active.length && Date.now() < deadline);
        assert.equal(active.length, 0, 'startup cancellation must not leave owned children');
      } finally {
        await Promise.allSettled([browser?.close(), owner?.close()]);
        await rm(directory, { recursive: true, force: true });
      }
    },
  );

test(
  'a writable profile cannot alias the private control or policy directory',
  { skip: !enabled },
  async () => {
    const environment = { ...process.env, HERTZBEAT_BROWSER_EGRESS_MODE: 'namespace' };
    const owner = await prepareBrowserEgress(environment, { probeOnly: true });
    try {
      const directory = dirname(owner.launchOptions.env.HERTZBEAT_BROWSER_EGRESS_CONFIG);
      await assert.rejects(
        chromium.launchPersistentContext(directory, {
          ...browserLaunchOptions(environment, undefined, owner),
          timeout: 2000,
        }),
      );
      assert.equal(owner.capability.status, 'UNVERIFIED');
    } finally {
      await owner.close();
    }
  },
);

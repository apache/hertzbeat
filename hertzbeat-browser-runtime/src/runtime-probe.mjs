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
import { constants } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { access, stat } from 'node:fs/promises';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import { browserLaunchOptions } from './browser-launch.mjs';
import { NekoDesktop } from './neko-desktop.mjs';
import { browserEgressMode, prepareBrowserEgress } from './browser-egress.mjs';
import { BrowserRequestPolicy } from './browser-request-policy.mjs';
import { pendingResetProtocol } from './egress-target-policy.mjs';

const failure = (code, checks = []) => Object.assign(new Error(code), { code, checks });
const portKeys = ['HERTZBEAT_BROWSER_NEKO_HTTP_PORT', 'HERTZBEAT_BROWSER_NEKO_MEDIA_PORT'];
const probeTimeoutMs = 17_000;

/** Reserve the 2.4s shutdown window inside the Collector probe limits (20s ordinary, 30s managed). */
export async function withProbeDeadline(action, cancel, timeoutMs = probeTimeoutMs) {
  let timer;
  try {
    return await Promise.race([Promise.resolve().then(action), new Promise((_, reject) => {
      timer = setTimeout(() => {
        try { Promise.resolve(cancel()).catch(() => {}); }
        catch { /* The failed probe must still settle if its cleanup callback fails. */ }
        finally { reject(Object.assign(failure('RUNTIME_START_FAILED'), { probeTimedOut: true })); }
      }, timeoutMs);
    })]);
  } finally { clearTimeout(timer); }
}

async function executable(path) {
  try { await access(path, constants.X_OK); return (await stat(path)).isFile(); }
  catch { return false; }
}

/** Inspect only operator-configured executables; never downloads dependencies or reads model configuration. */
export async function checkNekoDependencies(environment, { platform = process.platform, available = executable } = {}) {
  if (platform !== 'linux') throw failure('NEKO_UNSUPPORTED_PLATFORM', [{ dependency: 'platform', ready: false }]);
  const binary = environment.HERTZBEAT_BROWSER_NEKO_BINARY;
  if (binary && !isAbsolute(binary)) throw failure('NEKO_CONFIGURATION_INVALID');
  for (const key of portKeys) {
    if (environment[key] !== undefined && (!/^[0-9]{1,5}$/.test(environment[key])
      || Number(environment[key]) < 1024 || Number(environment[key]) > 65535)) throw failure('NEKO_CONFIGURATION_INVALID');
  }
  if (environment[portKeys[0]] !== undefined && environment[portKeys[0]] === environment[portKeys[1]]) throw failure('NEKO_CONFIGURATION_INVALID');
  const path = String(environment.PATH ?? '').split(delimiter).filter(Boolean);
  const checks = await Promise.all([
    ['neko', 'NEKO_BINARY_MISSING', binary ? [binary] : []],
    ['Xvfb', 'NEKO_XVFB_MISSING', path.map(directory => join(directory, 'Xvfb'))],
    ['xauth', 'NEKO_XAUTH_MISSING', path.map(directory => join(directory, 'xauth'))],
    ['xclip', 'NEKO_XCLIP_MISSING', path.map(directory => join(directory, 'xclip'))],
  ].map(async ([dependency, errorCode, candidates]) => {
    const ready = (await Promise.all(candidates.map(available))).some(Boolean);
    return { dependency, ready, ...(ready ? {} : { errorCode }) };
  }));
  const missing = checks.find(check => !check.ready);
  if (missing) throw failure(missing.errorCode, checks);
  return checks.map(({ dependency, ready }) => ({ dependency, ready }));
}

/** Local launch/API/cleanup proof; this does not test a remote viewer's media reachability. */
export async function runRuntimeProbe(environment = process.env, owner = {}) {
  const started = Date.now();
  // The standalone doctor accepts the operator property name; Flow launch only accepts the private internal selector.
  environment = { ...environment, HERTZBEAT_BROWSER_EGRESS_MODE: environment.HERTZBEAT_BROWSER_EGRESS_MODE
    || environment.HERTZBEAT_BROWSER_RECORDING_EGRESS_MODE || 'disabled' };
  const egressMode = browserEgressMode(environment);
  const transport = environment.HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT || 'screenshot';
  if (!['screenshot', 'neko'].includes(transport)) throw failure('NEKO_CONFIGURATION_INVALID');
  if (egressMode === 'chromium-proxy' && transport !== 'screenshot') throw failure('BROWSER_EGRESS_CONFIGURATION_INVALID');
  if (Number(process.versions.node.split('.')[0]) !== 22) throw failure('NODE_VERSION_UNSUPPORTED');
  const checks = [{ dependency: 'node22', ready: true }];
  if (transport === 'neko') checks.push(...await checkNekoDependencies(environment));
  let playwright;
  try {
    playwright = await import('playwright');
    await import('@midscene/web/playwright');
  } catch { throw failure('NODE_DEPENDENCY_MISSING', checks); }
  checks.push({ dependency: 'playwright', ready: true }, { dependency: 'midscene', ready: true });
  let browser, context, desktop, egress, probeGate, nativePolicy, targetGate, egressReady = false, problem;
  try {
    if (transport === 'neko') {
      try {
        const probeEnvironment = { ...environment };
        // Readiness must not bind a fixed port reserved for a real Flow.
        for (const key of portKeys) delete probeEnvironment[key];
        desktop = await NekoDesktop.open(probeEnvironment, allocated => { desktop = allocated; owner.desktop?.(allocated); });
      } catch (error) {
        throw failure(error.message?.startsWith('INVALID_') ? 'NEKO_CONFIGURATION_INVALID' : 'NEKO_START_FAILED', checks);
      }
    }
    try {
      if (egressMode === 'chromium-proxy') {
        const { openPortableBrowser } = await import('./portable-browser.mjs');
        const targetPolicy = { protocol: 'managed-target-v1', grants: [], binding: { principal: 'runtime-probe',
          workspace: 'local-probe', rootFlowId: randomUUID(), targetId: 'runtime-probe', collectorZone: 'runtime-probe',
          browserSessionId: randomUUID(), revision: '0', expiresAt: started + probeTimeoutMs } };
        const opened = await openPortableBrowser({ chromium: playwright.chromium, environment, targetPolicy,
          register: value => {
            if (value.egress) { egress = value.egress; owner.egress?.(egress); }
            if (value.browser) { browser = value.browser; owner.browser?.(browser); }
            if (value.context) context = value.context;
            if (value.nativePolicy) nativePolicy = value.nativePolicy;
            if (value.targetGate) targetGate = value.targetGate;
          } });
        ({ browser, context, egress, nativePolicy, targetGate } = opened);
        // Probe a deny-all session with the same interception path as a recording, without contacting a site.
        probeGate = new BrowserRequestPolicy({ browser, context, page: opened.page, targetGate,
          policy: { request: intent => intent.discard() }, proxyCredentials: () => egress.proxyCredentials() });
        await probeGate.initialize();
        await nativePolicy.ready(opened.page);
        egressReady = nativePolicy.available && probeGate.nativeWebSocketCoverage && egress.capability.status === 'VERIFIED'
          && egress.capability.provider === 'chromium-fixed-proxy' && egress.capability.mode === egressMode
          && egress.pendingResetProtocol === pendingResetProtocol;
      } else {
        egress = await prepareBrowserEgress(environment, { desktop, probeOnly: true,
          register: allocated => { egress = allocated; owner.egress?.(allocated); } });
        const options = { ...browserLaunchOptions(environment, desktop, egress), timeout: 5000, handleSIGINT: false };
        if (egress) {
          context = await playwright.chromium.launchPersistentContext(egress.persistentProfile,
            { ...options, viewport: null, acceptDownloads: false, serviceWorkers: 'block' });
          browser = context.browser();
          if (!browser) throw new Error();
        } else browser = await playwright.chromium.launch(options);
        owner.browser?.(browser);
        if (egress) egressReady = (await egress.verifyBrowser(browser)).status === 'VERIFIED';
      }
      if (egress && !egressReady) throw failure('BROWSER_EGRESS_UNVERIFIED', checks);
      const session = await browser.newBrowserCDPSession();
      try {
        const { arguments: args } = await session.send('Browser.getBrowserCommandLine');
        if (args.includes('--no-sandbox')) throw new Error();
      } finally { await session.detach(); }
      if (desktop) {
        const page = context ? context.pages()[0] ?? await context.newPage()
          : await browser.newPage({ viewport: null, serviceWorkers: 'block' });
        await page.setContent('<title>HertzBeat runtime doctor</title><main>Runtime launch check</main>', { timeout: 3000 });
        if (!(await page.screenshot({ timeout: 3000 })).length) throw new Error();
      }
    } catch (error) {
      if (error.code === 'BROWSER_EGRESS_CLOSED') throw failure('BROWSER_EGRESS_UNVERIFIED', checks);
      if (error.code?.startsWith('BROWSER_EGRESS_')) throw error;
      if (egressMode === 'chromium-proxy') {
        // The portable owner already identifies Chromium launch failures at the launch call.
        if (['BROWSER_DNS_PROBE_FAILED', 'DOMAIN_UNVERIFIED'].includes(error.code)) {
          checks.push({ dependency: 'chromium-proxy', ready: false, errorCode: error.code });
        }
        throw failure('BROWSER_EGRESS_UNVERIFIED', checks);
      }
      throw failure(egressMode === 'disabled' ? 'CHROMIUM_UNAVAILABLE' : 'BROWSER_EGRESS_LAUNCH_FAILED', checks);
    }
    checks.push({ dependency: 'chromium', ready: true });
    if (desktop) {
      try { await desktop.take(); await desktop.release(); }
      catch { throw failure('NEKO_START_FAILED', checks); }
    }
  } catch (error) { problem = error; }
  finally {
    const outcomes = await Promise.allSettled([probeGate?.close(), nativePolicy?.close()]);
    outcomes.push(...await Promise.allSettled([targetGate?.close(), browser ? browser.close() : context?.close(), desktop?.close(), egress?.close()]));
    let stopped = !browser?.isConnected();
    if (desktop?.xauthority) {
      try { await access(dirname(desktop.xauthority)); stopped = false; }
      catch (error) { if (error.code !== 'ENOENT') stopped = false; }
    }
    if (!stopped || outcomes.some(outcome => outcome.status === 'rejected')) {
      problem = failure(egress ? 'BROWSER_EGRESS_CLEANUP_FAILED' : transport === 'neko' ? 'NEKO_CLEANUP_FAILED' : 'RUNTIME_START_FAILED', checks);
    }
  }
  if (problem) throw problem;
  return { protocolVersion: 2, status: 'READY', nodeVersion: process.version,
    playwrightLoaded: true, midsceneLoaded: true, chromiumStarted: true, chromiumSandbox: true,
    workspaceTransport: transport, ...(desktop ? { desktopReady: true, desktopStopped: true } : {}),
    ...(egress ? { egressMode, egressReady, egressStopped: true } : {}),
    cleanupStatus: 'COMPLETE', checks, durationMs: Date.now() - started };
}

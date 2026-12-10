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
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { browserEnvironment } from './browser-launch.mjs';
import { browserEgressPolicies, egressFailure } from './browser-egress.mjs';
import { describeTargetGateRuntime, mergeTargetGateBrowserArguments, verifyTargetGateBrowserFeatures } from './target-gate-artifact.mjs';

const require = createRequire(import.meta.url);
const core = dirname(createRequire(require.resolve('playwright/package.json')).resolve('playwright-core/package.json'));
const { chromiumSwitches } = require(join(core, 'lib/server/chromium/chromiumSwitches.js'));
const expectedVersion = require(join(core, 'browsers.json')).browsers.find(entry => entry.name === 'chromium').browserVersion;
const sdkFeatureFlag = chromiumSwitches(false, 'chromium').find(arg => arg.startsWith('--disable-features='));
const featureBase = sdkFeatureFlag + ',AsyncDns,DnsOverHttpsUpgrade,UseDnsHttpsSvcbAlpn,OptimizationHints';
const [featureFlag] = mergeTargetGateBrowserArguments([featureBase]);
const webRtcPolicy = 'disable_non_proxied_udp';
const switches = [
  '--disable-http2', '--disable-quic', '--dns-prefetch-disable', '--no-pings', '--disable-sync',
  '--disable-domain-reliability', '--host-resolver-rules=MAP * ~NOTFOUND,EXCLUDE 127.0.0.1',
  '--force-webrtc-ip-handling-policy=' + webRtcPolicy,
  '--disable-blink-features=DirectSockets,DirectSocketsInServiceWorkers,DirectSocketsInSharedWorkers,MulticastInDirectSockets,Presentation,Serial,WebUSB,WebBluetooth,FencedFrames',
];
const reject = () => { throw egressFailure('BROWSER_EGRESS_UNVERIFIED'); };

// The fixed profile blocks privileged/opaque schemes. The attested extension separately admits individual HTTP(S) documents.
export const portablePreferences = Object.freeze({
  policy: Object.freeze({ url_blocklist: Object.freeze([...browserEgressPolicies.URLBlocklist, 'chrome://policy/test']),
    url_allowlist: Object.freeze(['http://*', 'https://*', 'chrome://policy', 'chrome://sandbox']) }),
  policy_test_page_enabled: false, webrtc: Object.freeze({ ip_handling_policy: webRtcPolicy }),
  net: Object.freeze({ network_prediction_options: 2 }), credentials_enable_service: false,
  profile: Object.freeze({ password_manager_enabled: false }),
});

export async function describePortableRuntime(executable) {
  const runtime = await describeTargetGateRuntime(executable);
  // On macOS and Windows the entry executable loads the engine from a separate packaged image.
  let library;
  if (process.platform === 'darwin') library = join(dirname(executable), '..', 'Frameworks', 'Chromium Framework.framework',
    'Versions', expectedVersion, 'Chromium Framework');
  if (process.platform === 'win32') library = join(dirname(executable), 'chrome.dll');
  return library ? { ...runtime, engineSha256: (await describeTargetGateRuntime(library)).chromiumSha256 } : runtime;
}

export function portableLaunchOptions(environment, extension, server, viewport, timeout) {
  const env = browserEnvironment(environment);
  for (const key of Object.keys(env)) if (/proxy$/i.test(key)) delete env[key];
  return { channel: 'chromium', headless: true, chromiumSandbox: true, handleSIGINT: false, handleSIGTERM: false,
    handleSIGHUP: false, timeout, env, serviceWorkers: 'block', acceptDownloads: false, viewport,
    proxy: { server, bypass: '<-loopback>' },
    ignoreDefaultArgs: ['--disable-extensions', sdkFeatureFlag],
    args: [featureFlag, ...switches, '--disable-extensions-except=' + extension, '--load-extension=' + extension] };
}

export function verifyPortableArguments(args, { profile, extension, server, executable }) {
  if (!Array.isArray(args) || args[0] !== executable) reject();
  verifyTargetGateBrowserFeatures(featureBase, args);
  const required = ['--headless', '--enable-automation', '--remote-debugging-pipe', '--disable-background-networking',
    '--disable-back-forward-cache', '--disable-component-update', ...switches, '--proxy-server=' + server,
    '--proxy-bypass-list=<-loopback>', '--user-data-dir=' + profile, '--load-extension=' + extension,
    '--disable-extensions-except=' + extension];
  for (const flag of required) {
    const name = flag.split('=', 1)[0];
    const matches = args.filter(arg => arg === name || arg.startsWith(name + '='));
    if (matches.length !== 1 || matches[0] !== flag) reject();
  }
  if (args.some(arg => /^--(?:no-sandbox|disable-.*sandbox|single-process|in-process-gpu|disable-web-security|ignore-certificate-errors.*|no-proxy-server|proxy-auto-detect|proxy-pac-url|remote-debugging-port|disable-extensions|allow-running-insecure-content)(?:=|$)/.test(arg))) reject();
}

const run = promisify(execFile);
async function verifySandbox(root, page) {
  const { gpu } = await root.send('SystemInfo.getInfo');
  const { processInfo } = await root.send('SystemInfo.getProcessInfo');
  const renderers = processInfo.filter(p => p.type === 'renderer').map(p => p.id);
  if (gpu?.auxAttributes?.sandboxed !== true || !renderers.length || renderers.length > 32
      || renderers.some(pid => !Number.isSafeInteger(pid) || pid <= 0)) reject();
  if (process.platform === 'darwin') {
    // sandbox_check(pid, NULL, 0) queries Seatbelt on our own Chromium children. No Apple Events or elevated rights.
    const script = "ObjC.bindFunction('sandbox_check',['int',['int','void *','int']]);"
      + "function run(pids){return pids.every(pid => $.sandbox_check(Number(pid), $(), 0) === 1) ? 'sandboxed' : 'unknown'}";
    const { stdout } = await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script, ...renderers.map(String)],
      { env: {}, timeout: 1500, maxBuffer: 256 });
    if (stdout.trim() !== 'sandboxed') reject();
  } else if (process.platform === 'linux') {
    await page.goto('chrome://sandbox');
    if (!(await page.locator('body').innerText()).includes('adequately sandboxed')) reject();
  } else if (process.platform === 'win32') {
    await page.goto('chrome://sandbox');
    const verified = await page.evaluate(async ids => {
      const { sendWithPromise } = await import('chrome://resources/js/cr.js');
      const result = await sendWithPromise('requestSandboxDiagnostics');
      return ids.every(pid => result.renderer.some(p => p.processId === pid) && result.policies.some(p => p.processId === pid));
    }, renderers);
    if (!verified) reject();
  } else reject();
}

// Ask only our own listener for a challenge. The startup check releases no credentials and makes no target connection.
async function checkProxyChallenge(page, session, server) {
  const url = server + '/';
  let challenged = false;
  const pending = new Set();
  let failed = false;
  const send = (method, args) => {
    const op = session.send(method, args).catch(() => { failed = true; }).finally(() => pending.delete(op));
    pending.add(op);
  };
  session.on('Fetch.requestPaused', event => {
    if (event.request.url === url && event.request.method === 'GET') send('Fetch.continueRequest', { requestId: event.requestId });
    else send('Fetch.failRequest', { requestId: event.requestId, errorReason: 'BlockedByClient' });
  });
  session.on('Fetch.authRequired', event => {
    const c = event.authChallenge;
    if (event.request.url === url && c.source === 'Proxy' && c.origin === server && c.realm === 'HertzBeat'
        && c.scheme.toLowerCase() === 'basic' && !challenged) challenged = true;
    else failed = true;
    send('Fetch.continueWithAuth', { requestId: event.requestId, authChallengeResponse: { response: 'CancelAuth' } });
  });
  await session.send('Fetch.enable', { handleAuthRequests: true, patterns: [{ urlPattern: '*' }] });
  await page.goto(url, { waitUntil: 'commit', timeout: 1800 }).catch(() => {});
  await Promise.all(pending);
  if (failed || !challenged) reject();
}

export async function verifyPortableBrowser(browser, context, expected) {
  if (browser.version() !== expectedVersion || !browser.isConnected() || context.browser() !== browser) reject();
  const root = await browser.newBrowserCDPSession();
  let diagnostic;
  try {
    verifyPortableArguments((await root.send('Browser.getBrowserCommandLine')).arguments, expected);
    diagnostic = await context.newPage();
    await verifySandbox(root, diagnostic);
    const session = await context.newCDPSession(diagnostic);
    try {
      // Require Chromium's native denial on an inert opaque document before the business page can navigate.
      const blocked = await session.send('Page.navigate', { url: 'data:text/plain,hertzbeat-policy-check' });
      if (blocked.errorText !== 'net::ERR_BLOCKED_BY_ADMINISTRATOR') reject();
      await checkProxyChallenge(diagnostic, session, expected.server);
    } finally { await session.detach(); }
  } finally { try { await diagnostic?.close(); } finally { await root.detach(); } }
}

// The operator profile may coexist with machine policy only while it controls these settings.
// Keep the windowless policy target outside the recording context and retire on a conflicting update.
export async function watchPortablePolicies(control, browser, deadline, lost) {
  await control.open(browser);
  await control.waitForFunction(() => Array.from(document.querySelectorAll('policy-table'))
    .some(table => table.dataModel?.policies.some(row => row.name === 'ProxySettings')), undefined, { timeout: 2000 });
  const verified = await control.evaluate(async () => {
    const { addWebUiListener } = await import('chrome://resources/js/cr.js');
    const acceptable = () => {
      const rows = Array.from(document.querySelectorAll('policy-table')).flatMap(table => table.dataModel.policies);
      const guarded = /^(Proxy|Extension(Settings|Install)|URL(Blocklist|Allowlist)|DnsOverHttps|BuiltInDnsClientEnabled|WebRtcIPHandling|QuicAllowed|NetworkPredictionOptions|PolicyTestPageEnabled)/i;
      const safe = { DnsOverHttpsMode: 'off', BuiltInDnsClientEnabled: false, WebRtcIPHandling: 'disable_non_proxied_udp',
        QuicAllowed: false, NetworkPredictionOptions: 2, PolicyTestPageEnabled: false };
      return ['ProxySettings', 'URLBlocklist', 'URLAllowlist', 'WebRtcIPHandling'].every(name => rows.some(row => row.name === name))
        && rows.every(row => row.value === undefined || !guarded.test(row.name)
          || (Object.hasOwn(safe, row.name) && safe[row.name] === row.value));
    };
    let signal;
    globalThis.hertzbeatPolicyLoss = new Promise(resolve => { signal = resolve; });
    addWebUiListener('policies-updated', () => {
      try { if (acceptable()) return; } catch { /* Lost native policy data invalidates the session. */ }
      signal();
    });
    return acceptable();
  });
  if (!verified) reject();
  const events = await browser.newBrowserCDPSession();
  try {
    const { targetInfos } = await events.send('Target.getTargets');
    const monitors = targetInfos.filter(target => target.type === 'other' && target.url === 'chrome://policy/');
    if (monitors.length !== 1) reject();
    const [{ targetId }] = monitors;
    const removed = event => { if (event.targetId === targetId) lost(); };
    events.on('Target.targetDestroyed', removed);
    events.on('Target.targetCrashed', removed);
    events.on('Target.targetInfoChanged', ({ targetInfo }) => {
      if (targetInfo.targetId === targetId && targetInfo.url !== 'chrome://policy/') lost();
    });
    await events.send('Target.setDiscoverTargets', { discover: true });
    const current = (await events.send('Target.getTargetInfo', { targetId })).targetInfo;
    if (current.type !== 'other' || current.url !== 'chrome://policy/') reject();
    void control.evaluate(() => globalThis.hertzbeatPolicyLoss, undefined, Math.max(1, deadline - Date.now())).then(lost, lost);
    return events;
  } catch (error) { await events.detach().catch(() => {}); throw error; }
}

export function portableRealmFingerprint({ nativeRealm, executor, dnsPolicy, guardDigest, proxyDigest, runtime }) {
  return createHash('sha256').update(JSON.stringify({ provider: 'chromium-fixed-proxy', mode: 'chromium-proxy',
    platform: process.platform, nativeRealm, executor, dnsPolicy, guardDigest, proxyDigest, runtime,
    expectedVersion, switches, featureFlag, portablePreferences })).digest('hex');
}

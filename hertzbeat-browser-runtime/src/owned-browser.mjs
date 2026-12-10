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
import { browserLaunchOptions } from './browser-launch.mjs';
import { browserEgressMode, prepareBrowserEgress } from './browser-egress.mjs';
import { createDocumentPolicyDirectory, NativeDocumentPolicy } from './origin-policy-browser.mjs';
import { documentOrigin } from './origin-policy.mjs';
import { TargetPolicySession } from './target-policy-session.mjs';
import { normalizeTargetPolicy } from './egress-target-policy.mjs';
import { BrowserRequestPolicy } from './browser-request-policy.mjs';
import { TargetGateOwner } from './target-gate-owner.mjs';
import { restorePersistentState } from './persistent-state.mjs';
import { NekoDesktop } from './neko-desktop.mjs';

const failure = () => Object.assign(new Error('DOMAIN_UNVERIFIED'), { code: 'DOMAIN_UNVERIFIED' });

export function validateOwnedBrowserBootstrap(value, url, deadline) {
  try {
    if (!value || value.intentId !== null || value.intentDecision !== null
        || !Number.isSafeInteger(deadline) || deadline <= Date.now() || value.binding?.deadline !== deadline
        || !Array.isArray(value.allowlist) || value.allowlist.length > 64 || !Array.isArray(value.documentGrants) || !Array.isArray(value.denials)
        || !['INTERACTIVE', 'UNATTENDED'].includes(value.executionMode)
        || value.rootAdmission?.origin !== documentOrigin(url)
        || !['EXPLICIT_USER_START', 'REVIEWED_FLOW'].includes(value.rootAdmission?.source)
        || !value.allowlist.some(origin => documentOrigin(origin, true) === documentOrigin(url))
        || !value.targetPolicy || Object.keys(value.targetPolicy).some(key => !['protocol', 'binding', 'grants', 'realmFingerprint'].includes(key))) throw failure();
    const { realmFingerprint, ...native } = value.targetPolicy;
    const policy = normalizeTargetPolicy(native);
    normalizeTargetPolicy({ ...native, grants: value.documentGrants });
    if (policy.binding.browserSessionId !== value.binding.contextId || policy.binding.expiresAt !== deadline
        || realmFingerprint != null && !/^[a-f0-9]{64}$/.test(realmFingerprint)) throw failure();
  } catch { throw failure(); }
}

async function openNamespaceBrowser(chromium, environment, initialPolicy, viewport, pageOnly, interactive, adopt, onFailure) {
  let desktop;
  if (!pageOnly) {
    desktop = await NekoDesktop.open(environment, value => adopt({ desktop: value }));
    if (!desktop) throw failure();
    adopt({ desktop });
  }
  const policyStore = await createDocumentPolicyDirectory(); adopt({ policyStore });
  const egress = await prepareBrowserEgress(environment, { desktop, policyDirectory: policyStore.directory,
    targetPolicy: initialPolicy, register: value => adopt({ egress: value }) });
  const context = await chromium.launchPersistentContext(egress.persistentProfile,
    { ...browserLaunchOptions(environment, desktop, egress), handleSIGTERM: false,
      viewport, acceptDownloads: false, serviceWorkers: 'block' }); adopt({ context });
  const browser = context.browser();
  if (!browser) throw failure();
  adopt({ browser }); await egress.verifyBrowser(browser);
  const pages = context.pages();
  if (pages.length !== 1 || pages[0].url() !== 'about:blank') throw failure();
  const page = pages[0]; adopt({ page });
  if (desktop && interactive) await desktop.dismissStartupAutomationInfoBar(page);
  const targetGate = new TargetGateOwner({ browser, context, owner: egress,
    binding: initialPolicy.binding, onFailure }); adopt({ targetGate });
  await targetGate.initialize();
  const nativePolicy = new NativeDocumentPolicy({ browser, context, store: policyStore }); adopt({ nativePolicy });
  await nativePolicy.initialize();
  return { browser, context, egress, page, targetGate, nativePolicy };
}

/** Recording, Flow and session renewal share the same Manager-bound request policy. */
export async function openOwnedBrowser({ environment = process.env, url, deadline, domainBootstrap, storageState,
  purpose = 'recording', viewport = null, register = () => {}, onFailure = () => {}, cancelled = () => false }) {
  validateOwnedBrowserBootstrap(domainBootstrap, url, deadline);
  const mode = browserEgressMode(environment);
  const trusted = domainBootstrap.targetPolicy;
  const pageOnly = environment.HERTZBEAT_BROWSER_WORKSPACE_TRANSPORT === 'screenshot';
  if (mode === 'disabled' || mode === 'chromium-proxy' && !pageOnly
      || !['recording', 'replay', 'operator'].includes(purpose)) throw failure();
  // Match the Manager's BrowserDirectRecordingIdentity; the Collector supplies the binding unchanged.
  if (pageOnly) {
    const direct = trusted.binding.targetId === 'direct-recording', directRoot = trusted.binding.rootFlowId.startsWith('direct-recording:v1:');
    if (purpose === 'recording') {
      if (!direct || !directRoot || domainBootstrap.executionMode !== 'INTERACTIVE'
          || domainBootstrap.rootAdmission.source !== 'EXPLICIT_USER_START' || storageState !== undefined) throw failure();
    } else {
      if (mode !== 'chromium-proxy' || direct || directRoot) throw failure();
      const sessionRoot = trusted.binding.rootFlowId.startsWith('session:');
      if (purpose === 'replay' && (sessionRoot || trusted.binding.targetId === 'operator')) throw failure();
      if (purpose === 'operator' && (!sessionRoot || trusted.binding.targetId !== 'operator' || storageState !== undefined
          || domainBootstrap.executionMode !== 'INTERACTIVE' || domainBootstrap.rootAdmission.source !== 'EXPLICIT_USER_START')) throw failure();
    }
  }
  const owned = {};
  const adopt = value => {
    Object.assign(owned, value); register(value);
    if (cancelled()) throw new Error('runtime_cancelled');
  };
  try {
    const { chromium } = await import('playwright');
    const failScope = () => {
      onFailure();
      void (owned.originPolicy ?? owned.egress)?.close().catch(() => {});
    };
    const initialPolicy = { protocol: trusted.protocol, binding: { ...trusted.binding, revision: '0' }, grants: [] };
    const { browser, context, egress, page, targetGate, nativePolicy } = mode === 'chromium-proxy'
      ? await (await import('./portable-browser.mjs')).openPortableBrowser({ chromium, environment, targetPolicy: initialPolicy,
        viewport, register: adopt, onFailure: failScope })
      : await openNamespaceBrowser(chromium, environment, initialPolicy, viewport, pageOnly,
        domainBootstrap.executionMode === 'INTERACTIVE', adopt, failScope);
    if (storageState !== undefined) {
      await nativePolicy.apply([documentOrigin(url)]);
      await restorePersistentState(context, storageState, [new URL(url).origin], { deadline, cancelled });
      await nativePolicy.apply([]);
    }
    const originPolicy = new TargetPolicySession({ native: nativePolicy, owner: egress, deadline,
      targetPolicy: trusted, rootAdmission: domainBootstrap.rootAdmission, documentGrants: domainBootstrap.documentGrants,
      denials: domainBootstrap.denials,
      executionMode: domainBootstrap.executionMode }); adopt({ originPolicy });
    const gate = new BrowserRequestPolicy({ browser, context, page, policy: originPolicy, targetGate,
      proxyCredentials: mode === 'chromium-proxy' ? () => egress.proxyCredentials() : undefined,
      onFailure: failScope });
    originPolicy.attachGate(gate); await gate.initialize();
    const domainReply = await originPolicy.apply(domainBootstrap);
    await nativePolicy.ready(page);
    if (pageOnly) {
      if (domainReply.status !== 'APPLIED' || originPolicy.capability.status !== 'VERIFIED'
          || egress.capability.status !== 'VERIFIED') throw failure();
      adopt({ workspaceTransport: 'screenshot' });
    }
    return { ...owned, domainReply };
  } catch (error) {
    const results = await Promise.allSettled([owned.originPolicy?.close(), owned.targetGate?.close(), owned.nativePolicy?.close(),
      owned.browser ? owned.browser.close() : owned.context?.close(), owned.egress?.close(),
      owned.policyStore?.close(), owned.desktop?.close()]);
    if (results.some(value => value.status === 'rejected')) error.cleanupStatus = 'PARTIAL';
    throw error;
  }
}

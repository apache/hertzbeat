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
import { visibleReadyText } from './auth-session.mjs';
import { discoverLogin, hasHumanChallenge, requireLoginOrigin, validateLoginHandles } from './login-discovery.mjs';
import { createLoginTrace, selectedControls } from './login-trace.mjs';
import { guardLoginNetwork } from './login-network.mjs';
import { sanitizeLoginValues } from './login-privacy.mjs';

/** Login material is provided only over the private worker pipe, never via prompts or reports. */
export function validateLogin(login, targetUrl) {
  if (login === undefined) return undefined;
  if (!login || typeof login !== 'object' || Array.isArray(login)) throw new Error('invalid_login');
  const keys = ['origin', 'username', 'password', 'usernameLabel', 'passwordLabel', 'submitLabel', 'readyText', 'mode', 'deferred', 'releaseToken'];
  const text = value => typeof value === 'string' && value.trim() && value.length <= 500;
  if (Object.keys(login).some(key => !keys.includes(key)) || !text(login.origin) || !text(login.readyText)
      || !['manual', 'ai'].includes(login.mode ?? 'manual')) throw new Error('invalid_login');
  if (login.deferred === true) {
    if (login.username !== undefined || login.password !== undefined || !/^[a-f0-9-]{36}$/.test(login.releaseToken ?? '')) {
      throw new Error('invalid_login');
    }
  } else if (!text(login.username) || !text(login.password)) throw new Error('invalid_login');
  if ((login.mode ?? 'manual') === 'manual'
      && ['usernameLabel', 'passwordLabel', 'submitLabel'].some(key => !text(login[key]))) throw new Error('invalid_login');
  const origin = new URL(login.origin);
  if (origin.username || origin.password || origin.origin !== new URL(targetUrl).origin) throw new Error('credential_origin_mismatch');
  return { ...login, mode: login.mode ?? 'manual', origin: origin.origin };
}

export async function manualHandles(page, login) {
  const frame = page.mainFrame();
  let submit = page.getByRole('button', { name: login.submitLabel, exact: true });
  if (await submit.count() === 0) {
    // Icon fonts can add private-use characters to an otherwise exact accessible name.
    const label = login.submitLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    submit = page.getByRole('button', { name: new RegExp('^[\\s\\p{Co}]*' + label + '[\\s\\p{Co}]*$', 'u') });
  }
  const locators = { account: page.getByLabel(login.usernameLabel, { exact: true }),
    password: page.getByLabel(login.passwordLabel, { exact: true }),
    submit };
  const selected = {};
  const dispose = async () => Promise.all(Object.values(selected).map(({ handle }) => handle.dispose().catch(() => {})));
  try {
    for (const [key, locator] of Object.entries(locators)) {
      if (await locator.count() !== 1) throw new Error('login_fields_invalid');
      selected[key] = { handle: await locator.elementHandle(), frame };
    }
    return { ...selected, dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
}

/** Discovery completes and its Agent is destroyed before the private credential release. Never use aiInput for secrets. */
export async function performLogin(page, login, timeoutMs, options = {}) {
  const deadline = Date.now() + timeoutMs;
  let network;
  let completed = false;
  const trace = options.trace ?? createLoginTrace(page, undefined, options.onStep);
  trace.setDeadline?.(deadline, options.cancelled, () => {
    // Close the failed page so an uncooperative pending click/fill cannot act after timeout.
    if (!options.cancellationOwnsPage?.()) void page.close().catch(() => {});
  });
  const remaining = () => {
    if (options.cancelled?.()) throw new Error('runtime_cancelled');
    network?.check();
    const time = deadline - Date.now();
    if (time <= 0) throw new Error('login_timeout');
    return time;
  };
  let selected;
  let material;
  let humanCompleted = false;
  const handoff = async () => {
    if (options.executionMode === 'UNATTENDED' || !options.humanRequired) throw new Error('login_human_required');
    await options.beforeRelease?.();
    trace.secret?.();
    options.onSecretPhase?.();
    await options.humanRequired({ origin: login.origin, readyText: login.readyText, timeoutMs: remaining(),
      network, handles: selected ? [selected.account.handle, selected.password.handle] : [], values: material ? [material.username, material.password] : [],
      cancelled: options.cancelled, cancellationOwnsPage: options.cancellationOwnsPage });
    humanCompleted = true;
  };
  try {
    await trace.phase('login-validation', () => requireLoginOrigin(page, page.mainFrame(), login.origin));
    const challenge = { challenge: 'UNKNOWN' };
    await trace.phase('login-challenge-check', async () => {
      if (await hasHumanChallenge(page.mainFrame())) { challenge.challenge = 'DETECTED'; await handoff(); }
    }, challenge);
    if (humanCompleted) { completed = true; return { mode: 'human', submitted: true }; }
    if (login.mode === 'ai') {
      if (!options.query) throw new Error('login_discovery_unavailable');
      selected = await trace.phase('login-discovery', () => discoverLogin(page, login.origin, async (...args) => {
        remaining();
        const result = await options.query(...args);
        remaining();
        return result;
      }, options.onDiscovery, remaining, trace));
    } else selected = await trace.phase('login-discovery', () => manualHandles(page, login));
    const controls = { challenge: 'UNKNOWN' };
    await trace.phase('login-controls', async () => { controls.controls = await selectedControls(selected); }, controls, true);
    const frame = await trace.phase('login-validation', async () => {
      await options.beforeRelease?.();
      // A challenge may appear after discovery. Hand over before releasing stored material.
      if (await hasHumanChallenge(page.mainFrame())) { await handoff(); return page.mainFrame(); }
      const validated = await validateLoginHandles(page, selected, login.origin);
      if (await hasHumanChallenge(validated)) await handoff();
      return validated;
    });
    if (humanCompleted) { completed = true; return { mode: 'human', submitted: true }; }
    remaining();
    network = await guardLoginNetwork(page, login.origin, evidence => trace.network?.(evidence));
    remaining();
    trace.secret?.();
    options.onSecretPhase?.();
    material = await trace.phase('login-credential-release', async () => {
      const value = login.deferred ? await options.release?.({ origin: new URL(page.url()).origin,
        frameOrigin: new URL(frame.url()).origin, releaseToken: login.releaseToken })
        : { username: login.username, password: login.password };
      if (!value || typeof value.username !== 'string' || typeof value.password !== 'string'
          || !value.username.length || !value.password.length || value.username.length > 500 || value.password.length > 500) {
        throw new Error('credential_release_denied');
      }
      return value;
    });
    network.protect(material);
    // Recheck after release as page navigation and DOM replacement can race the Manager response.
    await trace.phase('login-validation', () => validateLoginHandles(page, selected, login.origin));
    await trace.phase('login-account-fill', async () => {
      await requireLoginOrigin(page, frame, login.origin);
      if (!await selected.account.handle.evaluate(element => element.isConnected)) throw new Error('login_discovery_stale');
      await selected.account.handle.fill(material.username, { timeout: remaining() });
    });
    await trace.phase('login-password-fill', async () => {
      await requireLoginOrigin(page, frame, login.origin);
      if (!await selected.password.handle.evaluate(element => element.isConnected)) throw new Error('login_discovery_stale');
      await selected.password.handle.fill(material.password, { timeout: remaining() });
    });
    await trace.phase('login-submit', async () => {
      await requireLoginOrigin(page, frame, login.origin);
      if (!await selected.submit.handle.evaluate(element => element.isConnected)) throw new Error('login_discovery_stale');
      await selected.submit.handle.click({ timeout: remaining() });
    });
    // No model sees the credential-filled page. The caller's explicit success text is checked deterministically.
    await trace.phase('login-success-check', async () => {
    while (true) {
      remaining();
      await requireLoginOrigin(page, frame, login.origin);
      if (await hasHumanChallenge(frame)) await handoff();
      if (await visibleReadyText(frame, login.readyText)
          && await frame.locator('input[type="password" i]:visible').count() === 0) {
        await requireLoginOrigin(page, frame, login.origin);
        break;
      }
      await new Promise(resolve => setTimeout(resolve, Math.min(100, remaining())));
    }
    });
    await trace.phase('login-sanitization', async () => {
    await sanitizeLoginValues(page, [material.username, material.password], [selected.account.handle, selected.password.handle]);
    network.check();
    });
    completed = true;
    return { mode: login.mode, submitted: true };
  } catch (failure) {
    try { network?.check(); } catch (blocked) { failure = blocked; }
    // Playwright errors can embed input values. Expose only our fixed classifications.
    const safe = new Set(['credential_origin_mismatch', 'login_network_origin_blocked', 'credential_release_denied', 'login_human_required', 'login_timeout',
      'login_sensitive_content', 'login_fields_invalid', 'login_fields_not_empty', 'login_candidate_limit', 'login_element_not_found',
      'login_discovery_invalid', 'login_discovery_stale', 'login_discovery_unavailable', 'runtime_cancelled']);
    throw new Error(failure?.name === 'TimeoutError' ? 'login_timeout' : safe.has(failure?.message) ? failure.message : 'login_failed');
  } finally {
    material = undefined;
    await selected?.dispose().catch(() => {});
    // A failed page may still have filled controls or pending handlers. Guard it until context closure.
    if (completed && !humanCompleted) await network?.dispose();
  }
}

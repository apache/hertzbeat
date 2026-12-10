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
import { configuredOrigin } from './target-scope.mjs';
import { loginSecretSelector } from './login-fields.mjs';

export function validateSession(value, target) {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || typeof value.readyText !== 'string' || !value.readyText.trim()
      || value.readyText.length > 500 || configuredOrigin(value.loginUrl) !== configuredOrigin(target)
      || typeof value.releaseToken !== 'string') throw new Error('invalid_session');
  const state = value.storageState;
  if (state !== null && state !== undefined && (!Array.isArray(state.cookies) || !Array.isArray(state.origins)
      || JSON.stringify(state).length > 262144)) throw new Error('invalid_session');
  return { ...value, storageState: state ?? undefined };
}

/** State is a credential. Retain only the explicitly selected target's storage, never the identity provider's profile. */
export function scopedStorage(state, target) {
  const url = new URL(target);
  return {
    cookies: state.cookies.filter(cookie => cookie.domain.replace(/^\./, '').toLowerCase() === url.hostname.toLowerCase()),
    origins: state.origins.filter(origin => origin.origin === url.origin),
  };
}

export function visibleReadyText(scope, text) {
  return scope.getByText(text, { exact: false }).filter({ visible: true }).first().isVisible();
}

/** A cookie lifetime is not authentication evidence. No input values or model are used. */
async function authenticationEvidence(page, session, active = () => true) {
  try {
    if (!active() || !page || page.isClosed() || configuredOrigin(page.url()) !== configuredOrigin(session.loginUrl)) return 'required';
    for (const frame of page.frames()) {
      if (!active()) return 'required';
      if (await frame.locator(`${loginSecretSelector}:visible`).count()) return 'required';
    }
    if (!active()) return 'required';
    const visible = await visibleReadyText(page, session.readyText);
    return visible && active() && configuredOrigin(page.url()) === configuredOrigin(session.loginUrl) ? 'authenticated' : 'pending';
  } catch { return 'pending'; }
}

export async function authenticated(page, session) {
  return await authenticationEvidence(page, session) === 'authenticated';
}

/** A timed-out read may settle later, but must not launch another CDP probe. */
async function boundedAuthenticationEvidence(page, session, deadline) {
  let stopped = false, timer;
  const active = () => !stopped && page && !page.isClosed() && Date.now() < deadline;
  const expired = new Promise(resolve => {
    const check = () => {
      if (!active()) resolve('required');
      else timer = setTimeout(check, Math.min(25, deadline - Date.now()));
    };
    check();
  });
  try { return await Promise.race([authenticationEvidence(page, session, active), expired]); }
  finally { stopped = true; clearTimeout(timer); }
}

/** Wait only within the caller's remaining phase budget; a visible login/challenge ends the wait. */
export async function waitForAuthentication(page, session, timeoutMs) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) return false;
  const deadline = Date.now() + timeoutMs;
  while (true) {
    const evidence = await boundedAuthenticationEvidence(page, session, deadline);
    if (!page || page.isClosed() || Date.now() >= deadline) return false;
    if (evidence !== 'pending') return evidence === 'authenticated';
    const remaining = deadline - Date.now();
    if (remaining <= 0) return false;
    await new Promise(resolve => setTimeout(resolve, Math.min(50, remaining)));
  }
}

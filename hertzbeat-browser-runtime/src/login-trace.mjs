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
import { writeFile, link, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename } from 'node:path';
import { MAX_SCREENSHOT_BYTES } from './screenshot.mjs';

const ERRORS = new Set(['credential_origin_mismatch', 'login_network_origin_blocked', 'credential_release_denied', 'login_human_required', 'login_timeout',
  'login_sensitive_content', 'login_fields_invalid', 'login_fields_not_empty', 'login_candidate_limit', 'login_element_not_found',
  'login_discovery_invalid', 'login_discovery_stale', 'login_discovery_unavailable', 'runtime_cancelled']);
export const loginError = error => error?.name === 'TimeoutError' ? 'login_timeout' : ERRORS.has(error?.message) ? error.message : 'login_failed';

/** No page values, HTML, model response or credential material enter the recorder. */
export function createLoginTrace(page, artifactPath, emit = () => {}) {
  let sequence = 0;
  let images = 0;
  let secretPhase = false;
  let network;
  let activePhase;
  let deadline;
  let cancelled = () => false;
  let stop = () => {};
  let stopped = false;
  const remaining = () => deadline === undefined ? undefined : Math.max(0, deadline - Date.now());
  const run = async (action, captureDeadline) => {
    if (deadline === undefined && captureDeadline === undefined) return action();
    let timer;
    const check = () => {
      const reason = cancelled() ? 'runtime_cancelled' : remaining() <= 0 ? 'login_timeout' : undefined;
      if (reason) {
        if (!stopped) { stopped = true; stop(); }
        throw new Error(reason);
      }
      if (captureDeadline !== undefined && Date.now() >= captureDeadline) throw new Error('login_capture_timeout');
    };
    try {
      check();
      const result = await Promise.race([Promise.resolve().then(action), new Promise((_, reject) => {
        timer = setInterval(() => { try { check(); } catch (error) { reject(error); } }, 20);
      })]);
      check();
      return result;
    } finally { clearInterval(timer); }
  };
  const capture = async () => {
    if (cancelled()) return { screenshotStatus: secretPhase ? 'SECRET_PHASE' : 'CANCELLED', captureFailure: new Error('runtime_cancelled') };
    if (deadline !== undefined && remaining() === 0) return { screenshotStatus: secretPhase ? 'SECRET_PHASE' : 'DEADLINE_EXPIRED', captureFailure: new Error('login_timeout') };
    if (secretPhase) return { screenshotStatus: 'SECRET_PHASE' };
    if (images >= 2 || !artifactPath) return { screenshotStatus: 'NOT_CAPTURED' };
    const captureStarted = Date.now();
    // The optional privacy scan and file publication share the screenshot's two-second budget.
    const captureDeadline = captureStarted + 2000;
    const measured = result => ({ ...result, captureDurationMs: Math.max(0, Date.now() - captureStarted) });
    let valid = true;
    let published;
    let publicationCleanup;
    const cleanPublication = () => {
      if (published) publicationCleanup ??= rm(published, { force: true }).catch(() => {});
      return publicationCleanup;
    };
    const check = () => {
      if (cancelled()) throw new Error('runtime_cancelled');
      if (!valid || deadline !== undefined && remaining() === 0) throw new Error('login_timeout');
      if (secretPhase) throw new Error('login_capture_secret');
      if (Date.now() >= captureDeadline) throw new Error('login_capture_timeout');
    };
    try {
      const result = await run(async () => {
        let temporary;
        let complete = false;
        try {
          check();
          for (const frame of page.frames()) {
            // Refuse instead of trying to redact echoed prefilled authentication values.
            const prefilled = await frame.locator('input,textarea,[contenteditable]').evaluateAll(elements => elements.some(element =>
              element.value || element.isContentEditable && element.textContent));
            check();
            if (prefilled) return { screenshotStatus: 'PREFILLED_FIELDS' };
          }
          const path = artifactPath.replace(/\.png$/, `-login-${images++}.png`);
          const masks = page.frames().map(frame => frame.locator('input,textarea,[contenteditable],img,svg,canvas,video,iframe,object,embed'));
          const bytes = await page.screenshot({ type: 'png', fullPage: false, scale: 'css', animations: 'disabled',
            timeout: Math.max(1, Math.min(captureDeadline, deadline ?? Infinity) - Date.now()),
            mask: masks, maskColor: '#111827', style: '* { background-image: none !important; color: transparent !important; text-shadow: none !important; } *::before, *::after { content: none !important; }' });
          check();
          if (bytes.length > MAX_SCREENSHOT_BYTES) return { screenshotStatus: 'SIZE_LIMIT' };
          temporary = `${path}.${randomUUID()}.tmp`;
          await writeFile(temporary, bytes, { mode: 0o600, flag: 'wx' });
          check();
          // Never replace another trace publication at the protocol-defined destination.
          await link(temporary, path);
          published = path;
          check();
          complete = true;
          return { screenshotStatus: 'COMPLETE', screenshotRef: basename(path, '.png') };
        } finally {
          // A timed-out continuation may finish I/O later, but cannot publish a successful reference.
          // Cleanup is best effort; process termination cannot guarantee filesystem atomic cancellation.
          if (temporary) await rm(temporary, { force: true }).catch(() => {});
          if (published && (!complete || !valid || secretPhase || cancelled() || deadline !== undefined && remaining() === 0)) {
            await cleanPublication();
          }
        }
      }, captureDeadline);
      check();
      return measured(result);
    } catch (error) {
      valid = false;
      void cleanPublication();
      if (['login_timeout', 'runtime_cancelled'].includes(error.message)) {
        return measured({ screenshotStatus: secretPhase ? 'SECRET_PHASE' : error.message === 'login_timeout' ? 'DEADLINE_EXPIRED' : 'CANCELLED', captureFailure: error });
      }
      return measured({ screenshotStatus: secretPhase ? 'SECRET_PHASE' : 'CAPTURE_FAILED' });
    } finally { valid = false; }
  };
  return {
    setDeadline(value, isCancelled = () => false, onStop = () => {}) {
      if (!Number.isSafeInteger(value)) throw new Error('login_timeout');
      deadline = deadline === undefined ? value : Math.min(deadline, value);
      cancelled = isCancelled;
      stop = onStop;
    },
    network(value) { network = { ...value, phase: activePhase }; },
    secret() { secretPhase = true; },
    async phase(type, action, details = {}, screenshot = false) {
      const previousPhase = activePhase;
      activePhase = type;
      const startedAt = Date.now();
      const startedRemainingMs = remaining();
      const record = { index: -100 - sequence++, type, status: 'RUNNING', durationMs: 0, failureKind: null,
        evidence: { startedAt, startedRemainingMs, ...details, screenshotStatus: secretPhase ? 'SECRET_PHASE' : 'NOT_CAPTURED' } };
      emit(record);
      let failure;
      try { return await run(action); }
      catch (error) {
        failure = loginError(error);
        if (!stopped && ['login_timeout', 'runtime_cancelled'].includes(failure)) { stopped = true; stop(); }
        throw error;
      }
      finally {
        const image = screenshot || failure ? await capture() : { screenshotStatus: secretPhase ? 'SECRET_PHASE' : 'NOT_CAPTURED' };
        const captureFailure = image.captureFailure;
        delete image.captureFailure;
        const primaryFailure = failure;
        if (!failure && captureFailure) failure = loginError(captureFailure);
        if (captureFailure && !stopped) { stopped = true; stop(); }
        const finishedAt = Date.now();
        const evidence = { startedAt, startedRemainingMs, finishedAt, remainingMs: remaining(), ...details, ...(network ? { network } : {}), ...image };
        Object.assign(record, { status: failure === 'runtime_cancelled' ? 'CANCELLED' : failure ? 'FAILED' : 'PASSED',
          durationMs: finishedAt - startedAt, failureKind: failure?.toUpperCase() ?? null, evidence });
        activePhase = previousPhase;
        if (!primaryFailure && captureFailure) throw captureFailure;
      }
    },
  };
}

export async function selectedControls(selected) {
  const output = [];
  for (const role of ['account', 'password', 'submit']) {
    const entry = selected[role];
    const rect = await entry.handle.boundingBox();
    const type = await entry.handle.evaluate(element => element.type || element.getAttribute('role') || 'button');
    if (rect) output.push({ role, ref: entry.ref ?? role, type, rect: Object.fromEntries(Object.entries(rect).map(([key, value]) => [key, Math.round(value)])) });
  }
  return output;
}

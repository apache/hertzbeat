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
import { publicCaptureUrl } from './capture-origin.mjs';
import { semanticStep } from './semantic-step.mjs';
import { describeSemanticElement } from './semantic-element.mjs';

export function semanticPageLocator(page, locator) {
  let root = page;
  for (const frame of locator.frames ?? []) {
    const attribute = { id: 'id', testId: 'data-testid', title: 'title' }[frame.kind];
    root = root.frameLocator(`[${attribute}=${JSON.stringify(frame.name)}]`);
  }
  if (locator.kind === 'role') return root.getByRole(locator.role, { name: locator.name, exact: true });
  if (locator.kind === 'label') return root.getByLabel(locator.name, { exact: true });
  if (locator.kind === 'page') return root.locator(':root');
  if (locator.kind === 'id') return root.locator(`[id=${JSON.stringify(locator.name)}]`);
  return root.getByTestId(locator.name);
}

/** Capability check shared by callers; this does not replace live origin/element validation. */
export function supportsRecordedReplay(step, targetUrl, profile) {
  if (profile !== undefined && profile !== 'authorized-site-v1') return false;
  if (!step.sourceOrigin || ['navigate', 'scroll'].includes(step.type)) return true;
  const origin = new URL(targetUrl).origin;
  if (step.type === 'select') return step.sourceOrigin === origin;
  if (step.type === 'drag') return profile === 'authorized-site-v1' && step.sourceOrigin === origin && Boolean(step.locator) && !step.locator.frames;
  return profile === 'authorized-site-v1' && step.sourceOrigin === origin
    && ['tap', 'input', 'check'].includes(step.type)
    && (!step.navigation || new URL(step.navigation, step.navigationOrigin ?? origin).origin === origin);
}

/** Replay supported recorded actions with public strict locators, independent of model inference.
 * Drag owns this page: onAbortFailure must terminate its runtime if closure cannot be confirmed.
 * A skipEvidence error must not enter ordinary screenshot capture or reuse the page.
 */
export async function replaySemanticStep(page, raw, targetUrl, timeoutMs, options = {}) {
  const deadline = performance.now() + timeoutMs;
  const remaining = () => {
    const value = Math.ceil(deadline - performance.now());
    if (value <= 0) throw new Error('semantic_action_timeout');
    return value;
  };
  const step = semanticStep(raw);
  if (options.replayProfile !== undefined && options.replayProfile !== 'authorized-site-v1') throw new Error('semantic_action_unsupported');
  const ordinary = options.replayProfile === 'authorized-site-v1';
  if (!supportsRecordedReplay(step, targetUrl, options.replayProfile)) throw new Error('semantic_action_unsupported');
  if (ordinary && step.sourceOrigin && step.type === 'drag') {
    return replayAuthorizedDrag(page, step, targetUrl, deadline, options);
  }
  if (ordinary && step.sourceOrigin && ['tap', 'input', 'check'].includes(step.type)) {
    if (step.sourceOrigin !== new URL(targetUrl).origin) throw new Error('semantic_action_unsupported');
    return replayAuthorizedControl(page, step, targetUrl, remaining, options);
  }
  const initialOrigin = new URL(targetUrl).origin;
  const origin = step.sourceOrigin ?? initialOrigin;
  if (origin !== initialOrigin && !['tap', 'scroll', 'navigate'].includes(step.type)) throw new Error('semantic_action_unsupported');
  if (origin !== initialOrigin && !publicCaptureUrl(page.url())) throw new Error('semantic_action_unsupported');
  if (new URL(page.url()).origin !== origin) throw new Error('semantic_action_unsupported');
  if (step.type === 'navigate') {
    const url = new URL(step.target, step.navigationOrigin ?? origin).href;
    if (ordinary && origin === initialOrigin && step.sourceOrigin === origin &&
        options.previousTapNavigation === url && page.url() === url) return;
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: remaining() });
    if (page.url() !== url) throw new Error('semantic_action_unsupported');
    return;
  }
  let locator = semanticPageLocator(page, step.locator);
  // Locator.waitFor and subsequent actions are strict: never select one of several matches.
  await locator.waitFor({ state: 'attached', timeout: remaining() });
  // Origin-aware actions use an element handle so navigation cannot retarget a locator to a new document.
  if (step.sourceOrigin) {
    locator = await locator.elementHandle({ timeout: remaining() });
    if (!locator) throw new Error('semantic_action_unsupported');
  }
  if (new URL(page.url()).origin !== origin || origin !== initialOrigin && !publicCaptureUrl(page.url())) throw new Error('semantic_action_unsupported');
  const targetOrigin = await locator.evaluate(element => element.ownerDocument.location.origin, undefined, { timeout: remaining() });
  const descriptor = await locator.evaluate(describeSemanticElement, undefined, { timeout: remaining() });
  if (targetOrigin !== origin || descriptor.error || new URL(page.url()).origin !== origin
    || origin !== initialOrigin && !publicCaptureUrl(page.url())) throw new Error('semantic_action_unsupported');
  if (!['tap', 'key'].includes(step.type)) return replayControl(page, locator, descriptor, step, remaining, origin, options);
  if (step.type === 'tap' && descriptor.kind !== 'tap') throw new Error('semantic_action_unsupported');
  const action = () => step.type === 'tap' ? locator.click({ timeout: remaining() })
    : replayControl(page, locator, descriptor, step, remaining, origin, options);
  if (!step.navigation) {
    await action();
    if (new URL(page.url()).origin !== origin) throw new Error('semantic_action_unsupported');
    return;
  }
  const expected = new URL(step.navigation, step.navigationOrigin ?? origin).href;
  const navigationBudget = remaining();
  const arrived = page.waitForEvent('framenavigated', { predicate: frame => frame === page.mainFrame() && frame.url() === expected,
    timeout: navigationBudget });
  await Promise.all([arrived, action()]);
  await page.waitForLoadState('domcontentloaded', { timeout: remaining() });
  if (page.url() !== expected) throw new Error('semantic_action_unsupported');
}

async function replayControl(page, locator, descriptor, step, remaining, origin, options) {
  if (['input', 'select', 'check'].includes(step.type) && descriptor.kind !== step.type) {
    throw new Error('semantic_action_unsupported');
  }
  switch (step.type) {
    case 'input': return locator.fill(step.value, { timeout: remaining() });
    case 'select': return locator.selectOption(step.value, { timeout: remaining() });
    case 'check': return locator.setChecked(step.checked, { timeout: remaining() });
    case 'key':
      if (descriptor.kind !== 'input') throw new Error('semantic_action_unsupported');
      return locator.press(step.key, { timeout: remaining() });
    case 'scroll': return locator.evaluate((element, position) => {
      if (element === element.ownerDocument.documentElement) element.ownerDocument.defaultView.scrollTo(position.x, position.y);
      else element.scrollTo(position.x, position.y);
    }, { x: step.x, y: step.y }, { timeout: remaining() });
    case 'drag': {
      await locator.scrollIntoViewIfNeeded({ timeout: remaining() });
      const box = await locator.boundingBox({ timeout: remaining() });
      if (!box || descriptor.kind !== 'tap') throw new Error('semantic_action_unsupported');
      return ownedDrag(page, box, step, remaining, options.onAbortFailure, step.sourceOrigin ? async () => {
        const valid = await locator.evaluate((element, expected) => element.isConnected && element.ownerDocument.location.origin === expected, origin);
        if (!valid || new URL(page.url()).origin !== origin) throw new Error('semantic_action_unsupported');
      } : undefined);
    }
    case 'dragdrop': {
      let destination = semanticPageLocator(page, step.destination);
      await destination.waitFor({ state: 'attached', timeout: remaining() });
      if (step.sourceOrigin) {
        destination = await destination.elementHandle({ timeout: remaining() });
        if (!destination) throw new Error('semantic_action_unsupported');
      }
      const destinationOrigin = await destination.evaluate(element => element.ownerDocument.location.origin,
        undefined, { timeout: remaining() });
      const target = await destination.evaluate(describeSemanticElement, undefined, { timeout: remaining() });
      if (destinationOrigin !== origin || descriptor.kind !== 'tap' || target.error) throw new Error('semantic_action_unsupported');
      if (step.sourceOrigin) {
        await locator.scrollIntoViewIfNeeded({ timeout: remaining() });
        await destination.scrollIntoViewIfNeeded({ timeout: remaining() });
        const sourceBox = await locator.boundingBox(), targetBox = await destination.boundingBox();
        if (!sourceBox || !targetBox) throw new Error('semantic_action_unsupported');
        const verify = async () => {
          remaining();
          for (const handle of [locator, destination]) {
            const valid = await handle.evaluate((element, expected) => element.isConnected && element.ownerDocument.location.origin === expected,
              origin, { timeout: remaining() });
            if (!valid || new URL(page.url()).origin !== origin) throw new Error('semantic_action_unsupported');
          }
        };
        return ownedDrag(page, sourceBox, { dx: targetBox.x + targetBox.width / 2 - sourceBox.x - sourceBox.width / 2,
          dy: targetBox.y + targetBox.height / 2 - sourceBox.y - sourceBox.height / 2 }, remaining, options.onAbortFailure, verify);
      }
      return locator.dragTo(destination, { timeout: remaining() });
    }
    default: throw new Error('semantic_action_unsupported');
  }
}

// Fits inside the existing evidence/cleanup reserve; never extends the caller's action deadline.
const DRAG_CLOSE_GRACE_MS = 250;

async function ownedDrag(page, box, step, remaining, onAbortFailure, verify = async () => {}) {
  let invalid = false, timer, closing;
  const timeout = () => Object.assign(new Error('recorded_drag_timeout'),
    { code: 'RUNTIME_TIMEOUT', skipEvidence: true });
  const check = () => { if (invalid) throw timeout(); remaining(); };
  const expire = () => {
    invalid = true;
    if (closing) return closing;
    closing = (async () => {
      let closeTimer;
      try {
        await Promise.race([
          Promise.resolve().then(() => page.close({ runBeforeUnload: false })),
          new Promise((_, reject) => { closeTimer = setTimeout(() => reject(timeout()), DRAG_CLOSE_GRACE_MS); }),
        ]);
        if (!page.isClosed()) throw timeout();
      } catch {
        // The process owner must take over if this owned page cannot confirm closure.
        try { await onAbortFailure?.(); } finally { throw timeout(); }
      } finally { clearTimeout(closeTimer); }
      throw timeout();
    })();
    return closing;
  };
  const expired = new Promise((_, reject) => {
    timer = setTimeout(() => { expire().catch(reject); }, remaining());
  });
  const verifyOrExpire = async () => { try { await verify(); } catch { return expire(); } };
  const action = (async () => {
    try {
      check(); await verifyOrExpire(); await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); check();
      await verifyOrExpire(); await page.mouse.down(); check();
      await verifyOrExpire(); await page.mouse.move(box.x + box.width / 2 + step.dx, box.y + box.height / 2 + step.dy, { steps: 8 }); check();
      await verifyOrExpire();
    } finally {
      if (!invalid && !page.isClosed()) {
        check(); await page.mouse.up().catch(() => {}); check();
      }
    }
  })().catch(error => {
    if (invalid || error?.message === 'semantic_action_timeout') return expire();
    throw error;
  });
  try { return await Promise.race([action, expired]); }
  finally { clearTimeout(timer); }
}

// The recorder stores a link's visible caption. An image's alternate text can extend its accessible name.
async function authorizedControlHandle(page, step, expected, remaining) {
  const exact = semanticPageLocator(page, step.locator);
  if (!expected || step.type !== 'tap' || step.locator.role !== 'link' || step.locator.frames
      || step.target !== step.locator.name || !publicCaptureUrl(expected, true) || !publicCaptureUrl(page.url(), true)) {
    return { handle: await exact.elementHandle({ timeout: remaining() }) };
  }
  const links = page.getByRole('link').and(page.locator('a[href]:has(img[alt])'));
  // Match the entire caption with the recorder's whitespace normalization, including nested text.
  const literal = step.locator.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  const caption = links.filter({ hasText: new RegExp('^\\s*' + literal + '\\s*$', 'u') });
  try {
    // elementHandle waits for one strict match across both representations and binds that element.
    const handle = await exact.or(caption).elementHandle({ timeout: remaining() });
    const binding = await exact.evaluateAll((matches, selected) => {
      if (!matches.length) return 'caption';
      return matches.length === 1 && matches[0] === selected ? 'role' : 'ambiguous';
    }, handle);
    if (binding === 'ambiguous') throw new Error('semantic_action_unsupported');
    return { handle, byCaption: binding === 'caption' };
  } catch (error) {
    // A Playwright strictness error can include element markup and image labels.
    throw new Error(error.name === 'TimeoutError' ? 'semantic_action_timeout' : 'semantic_action_unsupported');
  }
}

/** Authorized ordinary-site semantics, not atomic protection against hostile document/focus changes. */
async function replayAuthorizedControl(page, step, targetUrl, remaining, options) {
  const origin = new URL(targetUrl).origin;
  const expected = step.navigation ? new URL(step.navigation, step.navigationOrigin ?? origin).href : undefined;
  if (new URL(page.url()).origin !== origin || expected && new URL(expected).origin !== origin) throw new Error('semantic_action_unsupported');
  const main = page.mainFrame();
  const changed = new Set();
  let owner, dispatched = false, arrived = false, invalid = false, timer, closing;
  const uncertain = () => Object.assign(new Error('semantic_action_uncertain'), { code: 'SEMANTIC_ACTION_UNCERTAIN', skipEvidence: true });
  const close = () => closing ??= (async () => {
    invalid = true;
    let timer;
    try {
      await Promise.race([page.close({ runBeforeUnload: false }), new Promise((_, reject) => {
        timer = setTimeout(() => reject(uncertain()), DRAG_CLOSE_GRACE_MS);
      })]);
      if (!page.isClosed()) throw uncertain();
    } catch {
      // Never let owner cleanup failures erase the uncertain-input suppression contract.
      try { await options.onAbortFailure?.(); } catch { /* The caller still receives an uncertain failure. */ }
    }
    finally { clearTimeout(timer); }
  })();
  const navigated = frame => {
    if (frame === main && dispatched && expected && !arrived && frame.url() === expected) arrived = true;
    else if (frame === main && dispatched && step.type === 'tap' && !expected && owner === main) {
      const url = new URL(frame.url());
      if (url.origin === origin && publicCaptureUrl(url.href, true)) arrived = true;
      else changed.add(frame);
    } else changed.add(frame);
  };
  page.on('framenavigated', navigated);
  const verify = () => {
    remaining();
    if (invalid || changed.has(main) || owner && changed.has(owner) || new URL(page.url()).origin !== origin) throw uncertain();
  };
  const work = async () => {
    const { handle, byCaption } = await authorizedControlHandle(page, step, expected, remaining);
    if (!handle) throw new Error('semantic_action_unsupported');
    owner = await handle.ownerFrame();
    if (!owner) throw new Error('semantic_action_unsupported');
    verify();
    let targetOrigin;
    try {
      // SOP, unlike the frame URL, distinguishes inherited srcdoc origin from opaque sandbox origins.
      targetOrigin = await handle.evaluate((element, expectedOrigin) => {
        const view = element.ownerDocument.defaultView;
        // document.domain may relax SOP without making the frame's serialized origin equal.
        if (view.origin !== expectedOrigin) return null;
        return view.top.location.origin;
      }, origin, { timeout: remaining() });
    } catch { throw new Error('semantic_action_unsupported'); }
    verify();
    const descriptor = await handle.evaluate(describeSemanticElement, undefined, { timeout: remaining() });
    verify();
    if (targetOrigin !== origin || descriptor.error || descriptor.kind !== step.type) throw new Error('semantic_action_unsupported');
    if (byCaption) {
      const recorded = descriptor.locator;
      if (owner !== main || recorded?.kind !== 'role' || recorded.role !== 'link' || recorded.name !== step.locator.name
          || !await handle.evaluate((link, destination) => {
            const target = link.target || document.querySelector('base[target]')?.target || '_self';
            return link instanceof HTMLAnchorElement && link.isConnected && link.getRootNode() === document
              && !link.matches('[download],[aria-label],[aria-labelledby]') && target.toLowerCase() === '_self'
              && link.href === destination;
          }, expected)) throw new Error('semantic_action_unsupported');
      verify();
    }
    dispatched = true;
    // Element handles avoid locator retargeting, but trusted dispatch itself is not document-atomic.
    const action = () => step.type === 'tap' ? handle.click({ timeout: remaining() })
      : step.type === 'input' ? handle.fill(step.value, { timeout: remaining() })
        : handle.setChecked(step.checked, { timeout: remaining() });
    if (expected) {
      await Promise.all([page.waitForEvent('framenavigated', { predicate: frame => frame === main && frame.url() === expected,
        timeout: remaining() }), action()]);
      await page.waitForLoadState('domcontentloaded', { timeout: remaining() });
      if (!arrived || page.url() !== expected) throw uncertain();
    } else {
      await action();
      if (arrived) await page.waitForLoadState('domcontentloaded', { timeout: remaining() });
    }
    verify();
    if (!expected && arrived) return page.url();
  };
  try {
    return await Promise.race([work(), new Promise((_, reject) => {
      timer = setTimeout(() => { invalid = true; void close().then(() => reject(uncertain()), () => reject(uncertain())); }, remaining());
    })]);
  } catch (error) {
    if (dispatched || error.skipEvidence || invalid) { await close(); throw uncertain(); }
    throw error;
  } finally { clearTimeout(timer); page.off('framenavigated', navigated); }
}

// Runs in the document. Never normalizes a sensitive hit up to a benign container.
// First slice conservatively rejects ALL editable controls and forms containing them.
export function inspectDragPoint({ x, y, origin }) {
  if (window !== window.top || window.origin !== origin || window.top.location.origin !== origin
      || !Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return false;
  let hit = document.elementFromPoint(x, y);
  if (!hit || hit.getRootNode() !== document) return false;
  for (let node = hit; node; node = node.parentElement) {
    if (node.matches('input,textarea,select,[contenteditable],iframe,frame,object,embed') || node.isContentEditable) return false;
    if (node.matches('form') && node.querySelector('input,textarea,select,[contenteditable]')) return false;
  }
  return true;
}

/** Same ownership/deadline/skipEvidence contract as replayAuthorizedControl.
 * Main document only; ordinary trusted sites, NOT atomic hostile-page protection.
 */
async function replayAuthorizedDrag(page, step, targetUrl, deadline, options) {
  const origin = new URL(targetUrl).origin;
  if (options.replayProfile !== 'authorized-site-v1' || step.type !== 'drag'
      || step.sourceOrigin !== origin || step.locator.frames || new URL(page.url()).origin !== origin) throw new Error('semantic_action_unsupported');
  const main = page.mainFrame();
  let changed = false, dispatched = false, invalid = false, timer, closing;
  const uncertain = () => Object.assign(new Error('semantic_action_uncertain'), { code: 'SEMANTIC_ACTION_UNCERTAIN', skipEvidence: true });
  const remaining = () => { const n = Math.ceil(deadline - performance.now()); if (invalid || changed || n <= 0 || new URL(page.url()).origin !== origin) throw uncertain(); return n; };
  const close = () => closing ??= (async () => {
    invalid = true;
    let t;
    const cleanupDeadline = performance.now() + 250;
    try {
      await Promise.race([Promise.resolve().then(() => page.close({ runBeforeUnload: false })), new Promise((_, reject) => { t = setTimeout(() => reject(uncertain()), 250); })]);
      if (!page.isClosed()) throw uncertain();
    } catch {
      clearTimeout(t);
      // Delegate once, but never let a stalled owner callback hold the failure result open.
      // Settlement here does not assert that either cleanup operation succeeded.
      const delegated = Promise.resolve().then(() => options.onAbortFailure?.()).catch(() => {});
      const grace = Math.max(0, cleanupDeadline - performance.now());
      if (grace > 0) await Promise.race([delegated, new Promise(resolve => { t = setTimeout(resolve, grace); })]);
    } finally { clearTimeout(t); }
  })();
  const navigated = frame => { if (frame === main) changed = true; };
  page.on('framenavigated', navigated);
  const work = async () => {
    const locator = semanticPageLocator(page, step.locator);
    await locator.waitFor({ state: 'attached', timeout: remaining() }); remaining();
    const handle = await locator.elementHandle({ timeout: remaining() }); remaining();
    if (!handle || await handle.ownerFrame() !== main) throw new Error('semantic_action_unsupported');
    remaining();
    const verifySource = async () => {
      remaining();
      const ok = await handle.evaluate((el, origin) => el.isConnected && el.getRootNode() === el.ownerDocument
        && el.ownerDocument.defaultView === el.ownerDocument.defaultView.top
        && el.ownerDocument.defaultView.origin === origin && el.ownerDocument.defaultView.top.location.origin === origin, origin);
      remaining();
      if (!ok) throw uncertain();
      const descriptor = await handle.evaluate(describeSemanticElement); remaining();
      if (descriptor.error || descriptor.kind !== 'tap') throw new Error('semantic_action_unsupported');
    };
    await verifySource();
    await handle.scrollIntoViewIfNeeded({ timeout: remaining() }); remaining();
    const box = await handle.boundingBox(); remaining();
    if (!box || box.width <= 0 || box.height <= 0) throw new Error('semantic_action_unsupported');
    const start = { x: box.x + box.width / 2, y: box.y + box.height / 2, origin };
    const end = { x: start.x + step.dx, y: start.y + step.dy, origin };
    const point = async coords => { remaining(); const ok = await page.evaluate(inspectDragPoint, coords); remaining(); if (!ok) throw new Error('semantic_action_unsupported'); };
    // Coordinates freeze after the only scroll. Source geometry may move during the drag.
    const verify = async () => { await verifySource(); await point(end); };
    const sourceHit = async () => {
      remaining();
      const ok = await handle.evaluate((el, p) => el.contains(el.ownerDocument.elementFromPoint(p.x, p.y)), start);
      remaining(); if (!ok) throw new Error('semantic_action_unsupported');
    };
    await point(start); await sourceHit(); await verify();
    dispatched = true; // Hover itself can execute site handlers or navigate.
    await page.mouse.move(start.x, start.y); remaining(); await verify(); await point(start); await sourceHit();
    await page.mouse.down(); remaining(); await verify();
    for (let i = 1; i <= 8; i++) {
      await verify();
      const next = { x: start.x + step.dx * i / 8, y: start.y + step.dy * i / 8, origin };
      await point(next);
      await page.mouse.move(next.x, next.y);
      remaining(); await verify();
    }
    await page.mouse.up(); remaining(); await verify(); // Never swallow or retry release.
  };
  try {
    await Promise.race([work(), new Promise((_, reject) => { timer = setTimeout(() => { invalid = true; void close().then(() => reject(uncertain())); }, remaining()); })]);
  } catch (error) {
    if (dispatched || invalid || error.skipEvidence) { await close(); throw uncertain(); }
    throw error;
  } finally { clearTimeout(timer); page.off('framenavigated', navigated); }
}

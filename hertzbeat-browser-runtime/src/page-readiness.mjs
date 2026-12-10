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
import { navigationInScope } from './target-scope.mjs';

/** Keep readiness evidence with the document and request that produced it. */
export function observeReadinessRequests(page, responses) {
  const pending = new WeakMap();
  let activeRoute = businessRoute(page.url());
  let mainNavigation;
  page.on('framenavigated', frame => {
    if (frame !== page.mainFrame()) return;
    const url = frame.url();
    const route = businessRoute(url);
    const committed = mainNavigation && mainNavigation.url().split('#', 1)[0] === url.split('#', 1)[0];
    if (committed || route !== activeRoute) responses.clear();
    // The outgoing page can finish more requests before commit. Only the document request crosses that boundary.
    if (committed && pending.has(mainNavigation)) responses.set(responseKey(url), pending.get(mainNavigation));
    mainNavigation = undefined;
    activeRoute = route;
  });
  page.on('request', request => {
    let documentUrl = page.url();
    if (request.isNavigationRequest()) {
      // Playwright may not know the frame of an early navigation yet.
      let frame;
      try { frame = request.frame(); } catch { /* Invalidate any earlier document evidence. */ }
      if (!frame || frame === page.mainFrame()) {
        responses.clear();
        mainNavigation = request;
        documentUrl = request.url();
      }
    }
    if (!navigationInScope(request.url(), documentUrl)) return;
    const key = responseKey(request.url());
    const observation = { finished: false };
    pending.set(request, observation);
    responses.delete(key);
    responses.set(key, observation);
    if (responses.size > 200) responses.delete(responses.keys().next().value);
  });
  page.on('response', response => {
    const observation = pending.get(response.request());
    if (observation) observation.status = response.status();
  });
  page.on('requestfinished', request => {
    const observation = pending.get(request);
    if (observation) observation.finished = true;
  });
  page.on('requestfailed', request => {
    if (request === mainNavigation) mainNavigation = undefined;
    const observation = pending.get(request);
    if (observation) observation.failed = true;
  });
}

function responseKey(address) {
  const url = new URL(address);
  return url.origin + url.pathname;
}

function businessRoute(address) {
  const url = new URL(address);
  // A named in-page anchor keeps the current view. Hash routers address a different view.
  if (!url.hash.startsWith('#/') && !url.hash.startsWith('#!/')) url.hash = '';
  return url.href;
}

/** A path in an inspection step is relative to the page currently under inspection. */
export function observedPageResponse(page, responses, path) {
  return responses?.get(new URL(page.url()).origin + path);
}

/** A visible Playwright match can include text from a hidden descendant. */
export function hasRenderedText(page, text, { ignoreCaseAndSpacing = false } = {}) {
  return page.getByText(text, { exact: false }).filter({ visible: true }).evaluateAll((matches, options) => {
    const fold = value => options.ignoreCaseAndSpacing
      ? value.replace(/[\u200b\u00ad]/g, '').trim().replace(/\s+/g, ' ').toLowerCase() : value;
    const expected = fold(options.text);
    return matches.some(element => {
      if (element instanceof HTMLInputElement) {
        return ['button', 'submit', 'reset'].includes(element.type) && fold(element.value).includes(expected);
      }
      // SVG text is rendered through the nearest HTML container.
      let container = element;
      while (container && !(container instanceof HTMLElement)) container = container.parentElement;
      return container != null && fold(container.innerText).includes(expected);
    });
  }, { text, ignoreCaseAndSpacing });
}

function renderingIsStable() {
  if (!document.body) return false;
  const key = '__hbReadiness';
  if (!window[key]) {
    const state = { changed: performance.now() };
    const observer = new MutationObserver(() => { state.changed = performance.now(); });
    observer.observe(document, { childList: true, subtree: true, characterData: true, attributes: true });
    window[key] = { state, observer };
  }
  const visible = element => !!(element.getClientRects().length && getComputedStyle(element).visibility !== 'hidden');
  return document.readyState !== 'loading'
    && ![...document.querySelectorAll('[aria-busy="true"], [role="progressbar"]')].some(visible)
    && [...document.images].filter(visible).every(img => img.complete)
    && performance.now() - window[key].state.changed >= 300;
}

/** Bounded rendering signals, not a claim that arbitrary business data has finished loading. */
export async function waitForPageReady(page, text, timeoutMs, options = {}) {
  const deadline = Date.now() + timeoutMs;
  const remaining = () => {
    const value = deadline - Date.now();
    if (value <= 0) throw new Error('page_ready_timeout');
    return value;
  };
  const requestComplete = () => {
    if (!options.requestPath) return true;
    const response = observedPageResponse(page, options.responses, options.requestPath);
    if (response?.status >= 400 || response?.failed) throw new Error('page_load_failed');
    return response?.finished === true;
  };
  try {
    const required = [page.locator('body')];
    if (options.selector) required.push(page.locator(options.selector).filter({ visible: true }).first());
    if (text) required.push(page.getByText(text, { exact: false }).filter({ visible: true }).first());
    while (true) {
      while (!requestComplete()) await new Promise(resolve => setTimeout(resolve, Math.min(50, remaining())));
      for (const locator of required) await locator.waitFor({ state: 'visible', timeout: remaining() });
      await page.waitForFunction(renderingIsStable, undefined, { timeout: remaining(), polling: 50 });
      // A route or render can replace an earlier signal while another condition settles.
      const visible = await Promise.all(required.map(locator => locator.isVisible()));
      if (visible.every(Boolean) && (!text || await hasRenderedText(page, text, { ignoreCaseAndSpacing: true }))
          && requestComplete()) return;
      await new Promise(resolve => setTimeout(resolve, Math.min(50, remaining())));
    }
  } catch (error) { throw new Error(error?.message === 'page_load_failed' ? 'page_load_failed' : 'page_ready_timeout'); }
  finally {
    await page.evaluate(() => { window.__hbReadiness?.observer.disconnect(); delete window.__hbReadiness; }).catch(() => {});
  }
}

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
const assetTypes = new Set(['script', 'stylesheet', 'font', 'image']);

/** Guard browser-generated requests; never construct or replay the site's login protocol. */
export async function guardLoginNetwork(page, origin, onBlocked = () => {}) {
  const context = page.context();
  const session = await context.newCDPSession(page);
  let values = [];
  context.once('close', () => { values = []; });
  let failure;
  let sameOriginOnly = false;
  let expectedAssetBlocks = false;
  const pendingBlocks = new Set();
  const settleBlocks = async () => { while (pendingBlocks.size) await Promise.all(pendingBlocks); };
  let humanSubmitted;
  const privateOrigin = candidate => values.some(value => candidate.toLowerCase().includes(value.toLowerCase())
    || candidate.toLowerCase().includes(encodeURIComponent(value).toLowerCase()));
  const reject = (url, navigation, method) => {
    try {
      const parsed = new URL(url);
      if (parsed.username || parsed.password) return 'login_sensitive_content';
      let path = parsed.pathname + parsed.search + parsed.hash;
      for (let pass = 0; pass < 4; pass += 1) {
        if (values.some(value => path.includes(value))) return 'login_sensitive_content';
        const decoded = decodeURIComponent(path.replaceAll('+', ' '));
        if (decoded === path) break;
        path = decoded;
      }
      if ((navigation || sameOriginOnly) && parsed.origin !== origin) return 'login_network_origin_blocked';
      if (humanSubmitted && (navigation || !['GET','HEAD','OPTIONS'].includes(method)) && !humanSubmitted()) return 'login_submission_unconfirmed';
    } catch { return 'login_sensitive_content'; }
  };
  const recordBlock = (error, method, type, navigation, url) => {
    const resourceType = String(type).toLowerCase();
    if (failure) return;
    failure = error;
    let safeOrigin;
    try {
      const parsed = new URL(url);
      const candidate = parsed.origin;
      if (error !== 'login_sensitive_content' && ['http:', 'https:'].includes(parsed.protocol)
          && !parsed.username && !parsed.password && candidate.length <= 300 && !privateOrigin(candidate)) safeOrigin = candidate;
    } catch { /* Invalid origins are not diagnostic output. */ }
    onBlocked({
      ...(safeOrigin ? { origin: safeOrigin } : {}), navigation: Boolean(navigation), firstBlockedAt: Date.now(),
      reason: error.toUpperCase(), method: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].includes(method) ? method : 'OTHER',
      resourceType: ['document', 'script', 'stylesheet', 'image', 'font', 'media', 'xhr', 'fetch', 'ping', 'other'].includes(resourceType) ? resourceType : 'other',
      outcome: 'BLOCKED_LOGIN',
    });
  };
  // A recording can show its admitted document after Chromium confirms denial of an ordinary static asset.
  // Navigations, active requests, private URLs or headers, and any unconfirmed denial remain terminal.
  const block = async (error, method, type, navigation, url, metadata, abort) => {
    const asset = expectedAssetBlocks && error === 'login_network_origin_blocked' && !navigation
      && method === 'GET' && assetTypes.has(String(type).toLowerCase());
    if (!asset) {
      try { recordBlock(error, method, type, navigation, url); }
      finally { await abort().catch(() => { failure ??= 'login_failed'; }); }
      return;
    }
    const observed = Promise.resolve().then(metadata).catch(() => undefined);
    const decision = (async () => {
      try {
        await abort();
        const details = await observed;
        if (!details) { failure ??= 'login_failed'; return; }
        const destination = new URL(url);
        const sensitive = details.hasBody || !['http:', 'https:'].includes(destination.protocol) || privateOrigin(destination.origin)
          || Object.entries(details.headers).some(([name, value]) => /^(?:authorization|proxy-authorization|cookie2?|x-api-key|x-auth-token)$/i.test(name)
            || values.some(secret => value.includes(secret) || value.includes(encodeURIComponent(secret))));
        if (sensitive) recordBlock('login_sensitive_content', method, type, navigation, url);
      } catch { failure ??= 'login_failed'; }
    })();
    pendingBlocks.add(decision);
    try { await decision; } finally { pendingBlocks.delete(decision); }
  };
  // Context routing also rejects new-window navigation before its first request.
  const routeGuard = async route => {
    const request = route.request();
    let error = reject(request.url(), request.isNavigationRequest(), request.method());
    try {
      if (request.isNavigationRequest() && request.frame().page() !== page) error ??= 'login_fields_invalid';
    } catch { error ??= 'login_fields_invalid'; }
    if (error) {
      await block(error, request.method(), request.resourceType(), request.isNavigationRequest(), request.url(),
        async () => ({ headers: await request.allHeaders(), hasBody: request.postDataBuffer() !== null }),
        () => route.abort('blockedbyclient'));
    }
    else await route.fallback();
  };
  // Playwright route handlers see only the first URL of a redirect chain.
  // Chromium Fetch checks every hop before transmission, including POST 307/308 redirects.
  const paused = async event => {
    const { request, resourceType, requestId } = event;
    const navigation = resourceType === 'Document';
    const error = reject(request.url, navigation, request.method);
    if (error) {
      await block(error, request.method, resourceType, navigation, request.url,
        () => ({ headers: request.headers, hasBody: request.hasPostData === true || request.postData !== undefined }),
        () => session.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }));
      return;
    }
    try {
      await session.send('Fetch.continueRequest', { requestId });
    } catch { failure ??= 'login_failed'; }
  };
  session.on('Fetch.requestPaused', paused);
  try {
    await session.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
    await context.route('**/*', routeGuard);
  } catch (error) {
    await session.detach().catch(() => {});
    throw error;
  }
  return {
    restrictOrigin({ recordingAssets = false } = {}) { sameOriginOnly = true; expectedAssetBlocks = recordingAssets; },
    requireManualSubmit(submitted) { humanSubmitted = submitted; },
    protect(material) { values = [material.username, material.password]; },
    protectValues(material) { values = material.filter(value => typeof value === 'string' && value.length); },
    check() { if (failure) throw new Error(failure); },
    settleBlocks,
    async dispose() {
      await context.unroute('**/*', routeGuard);
      await settleBlocks();
      await session.detach().catch(() => {});
      values = [];
    },
  };
}

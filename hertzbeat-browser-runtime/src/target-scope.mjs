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
import { chatGptResponsesFetch } from './chatgpt-responses.mjs';
import { validateBedrockIamConfig } from './bedrock-iam-config.mjs';
import { targetPolicyFailures } from './target-policy-codes.mjs';

/** Syntax and user-selected navigation scope only. Resolution and transport belong to the user's network. */
export function configuredOrigin(value) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new Error('invalid_target_url');
  }
  return url.origin;
}

export function navigationInScope(requestUrl, configuredTarget) {
  try {
    return configuredOrigin(requestUrl) === configuredOrigin(configuredTarget);
  } catch {
    return false;
  }
}

/** In single-origin mode, declarations must be checked before an asynchronous route denial arrives. */
export async function assertSingleOriginFrames(page, target, timeoutMs) {
  const timeout = () => Object.assign(new Error('frame_scope_timeout'), { code: 'RUNTIME_TIMEOUT' });
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1) throw timeout();
  const deadline = Date.now() + timeoutMs;
  let stopped = false, timer;
  const check = () => {
    if (stopped || Date.now() >= deadline) throw timeout();
    if (!page || page.isClosed()) throw new Error('runtime_cancelled');
  };
  const probe = (async () => {
    check();
    while (true) {
      const evidence = await page.locator('iframe,frame').evaluateAll(elements => {
        const sources = [], seen = new Set(), pending = [...elements];
        let incomplete = false, opaque = false;
        while (pending.length) {
          const element = pending.pop();
          if (seen.has(element)) continue;
          seen.add(element);
          if (!element.hasAttribute('srcdoc') && element.getAttribute('src')?.trim()) sources.push(element.src);
          if (element.hasAttribute('sandbox') && !Array.from(element.sandbox,
            token => token.replace(/[A-Z]/g, letter => letter.toLowerCase())).includes('allow-same-origin')) {
            opaque = true; continue;
          }
          // Inherited documents need no separate child execution context; null is not proof of safety.
          const document = element.contentDocument;
          if (!document) { incomplete = true; continue; }
          const roots = [document];
          while (roots.length) {
            const root = roots.pop();
            pending.push(...root.querySelectorAll('iframe,frame'));
            for (const child of root.querySelectorAll('*')) if (child.shadowRoot) roots.push(child.shadowRoot);
          }
        }
        return { sources, incomplete, opaque };
      });
      check();
      for (const source of evidence.sources) {
        if (!/^about:blank(?:#|$)/.test(source) && !navigationInScope(source, target)) {
          throw new Error('frame_origin_not_allowed');
        }
      }
      if (evidence.opaque) throw new Error('frame_origin_not_allowed');
      if (!evidence.incomplete) return;
      await new Promise(resolve => setTimeout(resolve, Math.min(25, deadline - Date.now())));
      check();
    }
  })();
  try {
    await Promise.race([probe, new Promise((_, reject) => {
      timer = setTimeout(() => { stopped = true; reject(timeout()); }, Math.max(0, deadline - Date.now()));
    })]);
    check();
  } finally { stopped = true; clearTimeout(timer); }
}

/** Model credentials only accompany the configured endpoint, with the HTTP client's normal TLS verification. */
export function installModelTransport(baseUrl, onRequest, protocol = 'chat-completions', iam) {
  if (!['chat-completions', 'chatgpt-responses', 'bedrock-chat-completions-sigv4'].includes(protocol)) throw new Error('model_protocol_unsupported');
  if (protocol === 'chatgpt-responses' && baseUrl.replace(/\/$/, '') !== 'https://api.openai.com/v1') {
    throw new Error('model_destination_not_configured');
  }
  const bedrock = protocol === 'bedrock-chat-completions-sigv4'
    ? validateBedrockIamConfig({ protocol, auth: iam?.deployment?.auth, region: iam?.deployment?.region, baseUrl, model: iam?.model }, iam?.deployment, iam?.actor) : null;
  const endpoint = new URL(`${baseUrl.replace(/\/$/, '')}/chat/completions`);
  configuredOrigin(endpoint.href);
  const requestBudget = bedrock ? iam.requestBudget ?? { used: 0, maxRequests: bedrock.maxRequests } : null;
  if (bedrock && (!Number.isSafeInteger(requestBudget.used) || requestBudget.used < 0
    || requestBudget.maxRequests !== bedrock.maxRequests)) throw new Error('bedrock_iam_configuration_invalid');
  const originalFetch = globalThis.fetch;
  let failure;
  const transportFailure = () => Object.assign(new Error(failure),
    failure === 'RUNTIME_TIMEOUT' ? { code: 'RUNTIME_TIMEOUT' } : {});
  globalThis.fetch = async (input, init) => {
    let actual;
    try { actual = new URL(input instanceof Request ? input.url : String(input)); }
    catch (error) { if (!bedrock) throw error; failure = 'model_destination_not_configured'; throw new Error('model_destination_not_configured'); }
    if (actual.href !== endpoint.href) {
      if (bedrock) failure = 'model_destination_not_configured';
      throw new Error('model_destination_not_configured');
    }
    if (failure) throw transportFailure();
    if (bedrock) {
      if (requestBudget.used >= requestBudget.maxRequests) { failure = 'bedrock_request_limit'; throw transportFailure(); }
      requestBudget.used++;
    }
    try { await onRequest(); }
    catch (error) {
      if (protocol !== 'chatgpt-responses' && !bedrock) throw error;
      const safeGateCodes = [...targetPolicyFailures, 'DOMAIN_TARGET_FORBIDDEN', 'DOMAIN_TARGET_UNRESOLVED',
        'DOMAIN_REALM_CHANGED', 'DOMAIN_UNVERIFIED', 'DOMAIN_APPROVAL_REQUIRED', 'runtime_cancelled', 'credential_release_denied', 'auth_required', 'auth_expired',
        'login_sensitive_content', 'frame_origin_not_allowed', 'navigation_origin_not_allowed', 'unsupported_popup'];
      failure = error?.code === 'RUNTIME_TIMEOUT' ? 'RUNTIME_TIMEOUT'
        : safeGateCodes.includes(error?.message) ? error.message : (bedrock ? 'bedrock_request_not_authorized' : 'chatgpt_request_not_authorized');
      throw transportFailure();
    }
    if (bedrock) {
      try {
        const { bedrockIamFetch } = await import('./bedrock-iam-transport.mjs');
        return await bedrockIamFetch(input, init, originalFetch, bedrock, iam);
      }
      catch { failure = 'bedrock_inference_failed'; throw transportFailure(); }
    }
    if (protocol === 'chatgpt-responses') {
      const response = await chatGptResponsesFetch(input, init, originalFetch);
      if (!response.ok) failure = response.headers.get('x-hertzbeat-model-error') || 'chatgpt_inference_failed';
      return response;
    }
    return originalFetch(input, { ...init, redirect: 'error' });
  };
  const restore = () => { globalThis.fetch = originalFetch; };
  // Midscene aiAssert converts transport exceptions into pass:false. Keep them separate from business failures.
  restore.assertHealthy = () => { if (failure) throw transportFailure(); };
  return restore;
}

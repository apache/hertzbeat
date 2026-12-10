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
/** Conservative public-document boundary, independent of network access permission. */
export function publicCaptureUrl(value, allowPublicRoute = false) {
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password
      || /(?:^|[./_-])(?:login|signin|sign-in|sign_in|auth|authorize|oauth|sso|callback|logout|password|otp)(?:[./_-]|$)/i
        .test(url.hostname + url.pathname)) return false;
    const suffix = url.href.slice(url.origin.length + url.pathname.length);
    if (!suffix) return true;
    if (!allowPublicRoute || url.href.length - url.origin.length > 2048 || url.pathname.includes('%')) return false;
    // Use literal components. Decoding arbitrary query or hash values would admit private data.
    const parts = /^(?:\?([^#]+))?(?:#(?:\/([^?#]+)(?:\?([^#]+))?)?)?$/.exec(suffix);
    if (!parts) return false;
    const views = ['dashboard', 'overview', 'list', 'details', 'metrics', 'logs', 'traces', 'services'];
    const route = parts[2]?.split('/') ?? [];
    if (route.length > 3 || !route.every(view => views.includes(view))) return false;
    const seen = new Set();
    for (const query of [parts[1], parts[3]]) {
      if (query === undefined) continue;
      for (const pair of query.split('&')) {
        const [key, value, extra] = pair.split('=');
        if (seen.has(key) || extra !== undefined) return false;
        const valid = key === 'page' && /^[1-9][0-9]{0,3}$/.test(value)
          || key === 'tab' && views.includes(value)
          || key === 'env' && ['dev', 'development', 'test', 'qa', 'stage', 'staging', 'prod', 'production'].includes(value);
        if (!valid) return false;
        seen.add(key);
      }
    }
    return true;
  } catch { return false; }
}

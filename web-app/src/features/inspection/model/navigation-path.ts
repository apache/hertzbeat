/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import { hasRecordedUrlParameters } from './browser-actions';

/** Same boundary as the runtime capture-origin gate. */
export const privateNavigationRoute =
  /(?:^|[./_-])(?:login|signin|sign-in|sign_in|auth|authorize|oauth|sso|callback|logout|password|otp)(?:[./_-]|$)/i;
const navigationViews = new Set(['dashboard', 'overview', 'list', 'details', 'metrics', 'logs', 'traces', 'services']);
const environments = new Set(['dev', 'development', 'test', 'qa', 'stage', 'staging', 'prod', 'production']);
// A literal # can stand alone. A query inside the fragment requires a route.
const suffixParts = /^(?:\?([^?#]+))?(?:#(?:\/([^?#]+)(?:\?([^?#]+))?)?)?$/u;
const semanticBase = 'https://semantic.invalid';

function canonicalPathname(value: string) {
  if (
    !value.startsWith('/') ||
    value.startsWith('//') ||
    /[?#\\\s\p{Cc}]/u.test(value) ||
    hasRecordedUrlParameters(value)
  )
    return false;
  try {
    return new URL(value, semanticBase).pathname === value;
  } catch {
    return false;
  }
}

function publicQuery(query: string | undefined, seen: Set<string>) {
  if (query === undefined) return true;
  for (const field of query.split('&')) {
    const separator = field.indexOf('=');
    if (separator < 1) return false;
    const key = field.slice(0, separator);
    const literal = field.slice(separator + 1);
    const allowed =
      (key === 'page' && /^[1-9][0-9]{0,3}$/u.test(literal)) ||
      (key === 'tab' && navigationViews.has(literal)) ||
      (key === 'env' && environments.has(literal));
    if (seen.has(key) || !allowed) return false;
    seen.add(key);
  }
  return true;
}

function publicSuffix(value: string) {
  const parts = suffixParts.exec(value);
  if (!parts) return false;
  const [, search, route, routeSearch] = parts;
  const segments = route?.split('/') ?? [];
  if (segments.length > 3 || !segments.every(segment => navigationViews.has(segment))) return false;
  const seen = new Set<string>();
  return publicQuery(search, seen) && publicQuery(routeSearch, seen);
}

/** Recorded navigation is a canonical pathname with an optional literal public business suffix. */
export function isNavigationPath(value: string) {
  const split = value.search(/[?#]/);
  if (split < 0) return canonicalPathname(value);
  const pathname = value.slice(0, split);
  return (
    canonicalPathname(pathname) &&
    !pathname.includes('%') &&
    !privateNavigationRoute.test(pathname) &&
    publicSuffix(value.slice(split))
  );
}

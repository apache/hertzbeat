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

import { requestAbortSignal } from './request-abort-signal';

import { withCookieHeaderAdmission } from './cookie-header-admission';
import { trackResponseCancellation } from './response-cancellation';

const CSRF_COOKIE = 'hb_ui_csrf';
const CSRF_HEADER = 'X-HertzBeat-CSRF';
const SESSION_PATH = '/api/ui/session';
const SESSION_REFRESH_PATH = '/api/ui/session/refresh';
const REQUEST_TIMEOUT_MS = 30_000;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export type BrowserSessionRefreshOptions = {
  convergence: 'local-only';
};

export type BrowserSessionRefreshResult =
  | { status: 'renewed' }
  | { status: 'rejected' }
  | { status: 'uncertain'; failure: 'unavailable' | 'contract' | 'error' }
  | { status: 'retired' };

type BrowserSessionRefreshCoordinator = (
  options?: BrowserSessionRefreshOptions
) => Promise<BrowserSessionRefreshResult>;

let sessionRefreshCoordinator: BrowserSessionRefreshCoordinator | undefined;

export type ApiRequestInit = RequestInit & { timeoutMs?: number };

export async function apiFetch(input: RequestInfo | URL, init: ApiRequestInit = {}) {
  const request = inputDefaults(input, init);
  const response = await fetchWithTimeout(input, request);
  const method = (request.method ?? 'GET').toUpperCase();

  if (response.status !== 401 || isSessionManagementRequest(input)) {
    return response;
  }
  const refreshed = await refreshBrowserSession();
  // A rejected mutation is never replayed automatically. Refresh still
  // converges the session identity so the caller does not remain in a stale
  // authenticated shell after revocation.
  if (!SAFE_METHODS.has(method) || !refreshed) return response;
  return fetchWithTimeout(input, request);
}

/**
 * Opens a caller-cancelled streaming request with the same browser-session and
 * CSRF policy as ordinary API calls, but without the 30-second response-body
 * deadline used for finite requests. Mutating streams are never replayed.
 */
export type StreamHeaderPhase = 'queued' | 'fetch_started' | 'headers_received';

export function apiStreamFetch(
  input: RequestInfo | URL,
  init: RequestInit = {},
  observe?: (phase: StreamHeaderPhase) => void
) {
  return fetchHeaders(input, inputDefaults(input, init), observe);
}

function isSessionManagementRequest(input: RequestInfo | URL) {
  const pathname = new URL(requestUrl(input), 'http://localhost').pathname;
  return pathname === SESSION_PATH || pathname === SESSION_REFRESH_PATH;
}

function requestUrl(input: RequestInfo | URL) {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function inputDefaults(input: RequestInfo | URL, init: ApiRequestInit): ApiRequestInit {
  return input instanceof Request
    ? {
        method: input.method,
        headers: input.headers,
        credentials: input.credentials,
        signal: input.signal,
        ...init
      }
    : init;
}

function withBrowserSession(init: RequestInit): RequestInit {
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  if (!SAFE_METHODS.has(method)) {
    const csrf = readCookie(CSRF_COOKIE);
    if (csrf) headers.set(CSRF_HEADER, csrf);
  }
  return {
    ...init,
    method,
    headers,
    credentials: init.credentials ?? 'same-origin'
  };
}

export function hasBrowserSessionRefreshCoordinator() {
  return sessionRefreshCoordinator !== undefined;
}

export function refreshBrowserSession(options?: BrowserSessionRefreshOptions) {
  return refreshBrowserSessionResult(options).then(result => result.status === 'renewed');
}

export function refreshBrowserSessionResult(options?: BrowserSessionRefreshOptions) {
  return Promise.resolve()
    .then(
      () =>
        sessionRefreshCoordinator?.(options) ??
        ({
          status: 'uncertain',
          failure: 'unavailable'
        } satisfies BrowserSessionRefreshResult)
    )
    .catch(
      () =>
        ({
          status: 'uncertain',
          failure: 'error'
        }) satisfies BrowserSessionRefreshResult
    );
}

/**
 * Installs the single application-level owner that can parse and publish a
 * refreshed session. The transport intentionally cannot maintain a second,
 * boolean-only identity beside the React Query session boundary.
 */
export function registerBrowserSessionRefreshCoordinator(coordinator: BrowserSessionRefreshCoordinator) {
  sessionRefreshCoordinator = coordinator;
  return () => {
    if (sessionRefreshCoordinator === coordinator) sessionRefreshCoordinator = undefined;
  };
}

function fetchHeaders(
  input: RequestInfo | URL,
  init: RequestInit,
  observe?: (phase: StreamHeaderPhase) => void,
  headerTimeoutMs?: number
) {
  const publish = (phase: StreamHeaderPhase) => {
    try {
      observe?.(phase);
    } catch {
      /* Diagnostics never control transport. */
    }
  };
  publish('queued');
  return withCookieHeaderAdmission(
    isSessionManagementRequest(input) ? 'exclusive' : 'shared',
    signal => {
      const prepared = withBrowserSession({ ...init, signal });
      publish('fetch_started');
      return fetch(input, prepared);
    },
    init.signal,
    headerTimeoutMs
  ).then(response => {
    publish('headers_received');
    return trackResponseCancellation(response, init.signal);
  });
}

function fetchWithTimeout(input: RequestInfo | URL, init: ApiRequestInit) {
  const { timeoutMs = REQUEST_TIMEOUT_MS, ...request } = init;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 605_000)
    throw new Error('Invalid request timeout');
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = requestAbortSignal(request.signal, timeout);
  return fetchHeaders(input, { ...request, signal }, undefined, timeoutMs);
}

function readCookie(name: string) {
  if (typeof document === 'undefined') return undefined;
  const prefix = `${encodeURIComponent(name)}=`;
  const item = document.cookie.split('; ').find(value => value.startsWith(prefix));
  return item ? decodeURIComponent(item.slice(prefix.length)) : undefined;
}

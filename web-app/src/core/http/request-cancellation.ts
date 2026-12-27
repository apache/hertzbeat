/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

const responseSignals = new WeakMap<Response, AbortSignal>();

// The request signal must outlive header admission because the caller can still cancel a pending body.
export function requestAbortSignal(caller: AbortSignal | null | undefined, deadline: AbortSignal) {
  if (!caller || caller === deadline) return deadline;
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([caller, deadline]);
  if (caller.aborted) return caller;
  if (deadline.aborted) return deadline;
  const combined = new AbortController();
  const options = { once: true, signal: combined.signal };
  for (const signal of [caller, deadline]) {
    signal.addEventListener('abort', () => combined.abort(signal.reason), options);
  }
  return combined.signal;
}

export function trackResponseSignal(response: Response, signal: AbortSignal) {
  responseSignals.set(response, signal);
  return response;
}

// A browser can reject the interrupted stream with a TypeError even when the request deadline fired.
export function bodyCancellation(response: Response, failure: unknown) {
  const signal = responseSignals.get(response);
  const reason: unknown = signal?.aborted ? signal.reason : failure;
  if (reason instanceof DOMException && (reason.name === 'AbortError' || reason.name === 'TimeoutError')) return reason;
  return undefined;
}

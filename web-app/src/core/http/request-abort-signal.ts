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

/** The first caller cancellation or deadline also applies while the response body is being read. */
export function requestAbortSignal(caller: AbortSignal | null | undefined, deadline: AbortSignal): AbortSignal {
  if (!caller || deadline === caller) return deadline;
  if (typeof AbortSignal.any === 'function') return AbortSignal.any([caller, deadline]);
  if (caller.aborted) return caller;
  if (deadline.aborted) return deadline;

  // Chrome 109 supports signal-bound event listeners. The first abort removes both listeners.
  const combined = new AbortController();
  const options = { once: true, signal: combined.signal };
  caller.addEventListener('abort', () => combined.abort(caller.reason), options);
  deadline.addEventListener('abort', () => combined.abort(deadline.reason), options);
  return combined.signal;
}

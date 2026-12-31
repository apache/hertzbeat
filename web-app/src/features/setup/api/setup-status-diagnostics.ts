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

const errorTypes = new Set(['TimeoutError', 'TypeError', 'SecurityError', 'SetupContractError', 'SetupRequestError']);
const mediaTypes = new Set(['application/json', 'application/xml', 'text/xml', 'text/html', 'text/plain']);

// Public status only. Never include error messages, response bodies, request parameters or arbitrary headers.
export function reportSetupStatusFailure(
  stage: 'transport' | 'http' | 'contract',
  error: unknown,
  response?: Response
) {
  try {
    const name = error instanceof Error || error instanceof DOMException ? error.name : '';
    if (name === 'AbortError') return;
    console.warn('Setup status request failed', {
      path: '/api/setup/status',
      stage,
      errorType: errorTypes.has(name) ? name : 'Error',
      status: response?.status ?? null,
      contentType: publicMediaType(response)
    });
  } catch {
    // Diagnostics must leave the original failure intact.
  }
}

function publicMediaType(response?: Response) {
  const media = response?.headers.get('Content-Type')?.split(';', 1)[0]?.trim().toLowerCase();
  if (!media) return null;
  return mediaTypes.has(media) ? media : 'other';
}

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
import { writeFile } from 'node:fs/promises';
import { verificationCodeSelector } from './login-fields.mjs';
import { recordingPagePrivacy } from './recording-credential-privacy.mjs';

export const MAX_SCREENSHOT_BYTES = 2 * 1024 * 1024;

export const credentialFields = [
  'input[type="email" i]', 'input[type="password" i]', '[autocomplete~="email" i]',
  '[autocomplete~="username" i]', '[autocomplete~="current-password" i]',
  '[autocomplete~="new-password" i]', '[autocomplete~="one-time-code" i]', verificationCodeSelector,
  '[id="username" i]', '[name="username" i]', '[id="password" i]', '[name="password" i]',
  // A companion account field often has only a page-specific name.
  'form:has(input[type="password" i]) :is(input:not([type="submit" i],[type="button" i],[type="reset" i]),textarea,select,[contenteditable])',
].join(',');

/** Stored evidence and model images use the full credential mask across all frames. */
export async function captureInspectionViewport(page, options, maskSelector = credentialFields) {
  const privacy = recordingPagePrivacy(page);
  if (privacy) return privacy.capture(options);
  const image = await page.screenshot({ ...options, fullPage: false,
    mask: page.frames().map(frame => frame.locator(maskSelector)), maskColor: '#111827' });
  if (recordingPagePrivacy(page)) throw new Error('WORKSPACE_STALE_FRAME');
  return image;
}

/** Keep evidence failure separate from the business result; never expose page error text. */
export async function captureScreenshot(page, path, options = {}) {
  // Keep the existing secret-phase contract while accepting bounded shutdown capture options.
  if (options === true || options?.sensitive === true) return 'REDACTED';
  const timeoutMs = typeof options === 'object' && options !== null ? options.timeoutMs ?? 2000 : 2000;
  let timer;
  let expired = false;
  try {
    return await Promise.race([
      (async () => {
        const bytes = await captureInspectionViewport(page, { type: 'png', animations: 'disabled', scale: 'css', timeout: timeoutMs });
        if (expired || !bytes.length) return 'CAPTURE_FAILED';
        if (bytes.length > MAX_SCREENSHOT_BYTES) return 'SIZE_LIMIT';
        await writeFile(path, bytes, { mode: 0o600 });
        return 'COMPLETE';
      })(),
      new Promise(resolve => { timer = setTimeout(() => { expired = true; resolve('CAPTURE_FAILED'); }, timeoutMs); })
    ]);
  } catch { return 'CAPTURE_FAILED'; }
  finally { clearTimeout(timer); }
}

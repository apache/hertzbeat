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
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { captureScreenshot, MAX_SCREENSHOT_BYTES } from './screenshot.mjs';

test('evidence hides the displayed session account and password fields while retaining ordinary content', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'inspection-privacy-'));
  const browser = await chromium.launch({ chromiumSandbox: true });
  try {
    const page = await browser.newPage();
    await page.setContent('<h1>Secure Area</h1><p>Logged in as <span id="username" style="display:inline-block;width:160px">Account A</span></p>'
      + '<input type="email" aria-label="Sign-in email" value="first@example.test">'
      + '<form><label>MFA code<input name="totpmfa" value="sample"></label></form>'
      + '<iframe srcdoc="<form><input aria-label=Account value=first><input type=password value=short></form>"></iframe>');
    const path = join(directory, 'evidence.png');
    async function evidence() {
      assert.equal(await captureScreenshot(page, path), 'COMPLETE');
      return readFile(path);
    }
    const original = await evidence();
    await page.locator('#username').evaluate(el => { el.textContent = 'Account B'; });
    await page.getByLabel('Sign-in email').fill('second@example.test');
    await page.getByLabel('MFA code').fill('second fixture');
    await page.frameLocator('iframe').getByLabel('Account').fill('another demo account');
    await page.frameLocator('iframe').locator('input[type=password]').fill('a longer private fixture');
    assert.ok(original.equals(await evidence()), 'account, password and verification code changes must be absent from captured pixels');
    assert.equal(await page.locator('#username').textContent(), 'Account B');
    await page.locator('h1').evaluate(el => { el.textContent = 'New evidence'; });
    assert.equal(original.equals(await evidence()), false);
  } finally {
    await browser.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('keeps a normal viewport image above the old 256 KiB thumbnail limit', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'inspection-capture-'));
  try {
    const path = join(directory, 'capture.png');
    const bytes = Buffer.alloc(700 * 1024, 1);
    assert.equal(await captureScreenshot({ frames: () => [], screenshot: async () => bytes }, path), 'COMPLETE');
    assert.deepEqual(await readFile(path), bytes);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
test('bounded capture reports the actual non-sensitive failure category', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'inspection-capture-'));
  try {
    const path = join(directory, 'capture.png');
    assert.equal(await captureScreenshot({ frames: () => [], screenshot: async () => Buffer.alloc(MAX_SCREENSHOT_BYTES + 1) }, path), 'SIZE_LIMIT');
    await assert.rejects(access(path));
    assert.equal(await captureScreenshot({ frames: () => [], screenshot: async () => { throw new Error('private-page-content'); } }, path), 'CAPTURE_FAILED');
    assert.equal(await captureScreenshot({ frames: () => [], screenshot: () => assert.fail('sensitive capture') }, path, true), 'REDACTED');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('new shutdown options preserve secret-phase suppression without browser access', async () => {
  assert.equal(await captureScreenshot({ frames: () => [], screenshot: () => assert.fail('sensitive capture') },
    '/unused-sensitive-evidence.png', { timeoutMs: 10, sensitive: true }), 'REDACTED');
});

test('bounded capture stops waiting when browser ignores its own deadline', async () => {
  const start = Date.now();
  assert.equal(await captureScreenshot({ frames: () => [], screenshot: () => new Promise(() => {}) },
    '/unused-timeout-evidence.png', { timeoutMs: 15 }), 'CAPTURE_FAILED');
  assert.ok(Date.now() - start < 1000);
});

test('an unresponsive capture times out and a late image is never written afterwards', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'inspection-late-capture-'));
  try {
    const path = join(directory, 'capture.png');
    let finish;
    const result = captureScreenshot({ frames: () => [], screenshot: () => new Promise(resolve => { finish = resolve; }) }, path, { timeoutMs: 25 });
    assert.equal(await result, 'CAPTURE_FAILED');
    finish(Buffer.from('late page image'));
    await new Promise(resolve => setImmediate(resolve));
    await assert.rejects(access(path));
  } finally { await rm(directory, { recursive: true, force: true }); }
});

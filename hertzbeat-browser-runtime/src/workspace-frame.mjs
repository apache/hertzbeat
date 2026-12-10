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
import { randomUUID } from 'node:crypto';
import { describeSemanticElement } from './semantic-element.mjs';
import { semanticPageLocator } from './semantic-replay.mjs';
import { loginSecretSelector, verificationCodeSelector } from './login-fields.mjs';
import { captureInspectionViewport } from './screenshot.mjs';

/** Read native CSS geometry without changing the retained page. */
async function nativeViewport(page) {
  let timer;
  try {
    return await Promise.race([
      page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight })),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('WORKSPACE_FRAME_UNAVAILABLE')), 1000); }),
    ]);
  } finally { clearTimeout(timer); }
}

export async function workspaceViewport(page) {
  const viewport = page.viewportSize() ?? await nativeViewport(page);
  if (!viewport || ![viewport.width, viewport.height].every(value => Number.isInteger(value) && value >= 1 && value <= 4096)) {
    throw new Error('WORKSPACE_FRAME_UNAVAILABLE');
  }
  return viewport;
}

/** Ephemeral masked viewport and handles for the current operator frame. */
export class WorkspaceFrame {
  #current;
  async clear() {
    const previous = this.#current;
    this.#current = undefined;
    await Promise.allSettled([...(previous?.buttons ?? []), ...(previous?.inputs ?? [])].map(item => item.handle.dispose()));
  }

  async assertSafe(page) {
    for (const frame of page.frames()) {
      if (await frame.locator(loginSecretSelector).count()) throw new Error('WORKSPACE_SENSITIVE');
    }
  }

  async capture(page, interactive = true) {
    await this.clear();
    const buttons = [];
    const inputs = [];
    try {
      if (interactive) {
        try { await this.assertSafe(page); }
        catch (error) { if (error.message === 'WORKSPACE_SENSITIVE') interactive = false; else throw error; }
      }
      const viewport = await workspaceViewport(page);
      const clickable = interactive ? [...await page.getByRole('button').all(), ...await page.getByRole('link').all()] : [];
      for (const locator of clickable.slice(0, 30)) {
        const target = ((await locator.getAttribute('aria-label')) || (await locator.innerText())).trim();
        if (!target || target.length > 200 || /[\x00-\x1f]/.test(target)
            || await page.getByRole('button', { name: target, exact: true }).count()
              + await page.getByRole('link', { name: target, exact: true }).count() !== 1 || !await locator.isEnabled()) continue;
        const handle = await locator.elementHandle();
        if (!handle) continue;
        const box = await handle.boundingBox();
        if (!box || box.x < 0 || box.y < 0 || box.x + box.width > viewport.width || box.y + box.height > viewport.height) {
          await handle.dispose();
          continue;
        }
        buttons.push({ target, ...box, handle });
      }
      const editable = interactive ? [...await page.getByRole('textbox').all(), ...await page.getByRole('searchbox').all()] : [];
      for (const locator of editable.slice(0, 20)) {
        if (!await locator.isVisible()) continue;
        const descriptor = await locator.evaluate(describeSemanticElement);
        if (descriptor.error || descriptor.kind !== 'input'
          || await semanticPageLocator(page, descriptor.locator).count() !== 1) continue;
        const handle = await locator.elementHandle();
        if (handle) inputs.push({ target: randomUUID(), label: descriptor.target, locator: descriptor.locator, handle });
      }
      const bytes = await captureInspectionViewport(page, { type: 'jpeg', quality: 45, timeout: 3000, animations: 'disabled' }, verificationCodeSelector);
      if (bytes.length > 300_000) throw new Error('WORKSPACE_FRAME_UNAVAILABLE');
      const id = randomUUID();
      this.#current = { id, page, buttons, inputs, time: Date.now(), url: page.url() };
      return { id, image: bytes.toString('base64'), ...viewport,
        buttons: buttons.map(({ handle, ...button }) => button), inputs: inputs.map(({ target, label }) => ({ target, label })) };
    } catch (error) {
      await Promise.allSettled([...buttons, ...inputs].map(item => item.handle.dispose()));
      throw new Error('WORKSPACE_FRAME_UNAVAILABLE');
    }
  }

  async input(page, id, target) {
    const frame = this.#current;
    const input = frame?.inputs.find(item => item.target === target);
    if (!frame || frame.id !== id || frame.page !== page || frame.url !== page.url()
      || Date.now() - frame.time > 15000 || !input) throw new Error('WORKSPACE_STALE_FRAME');
    const descriptor = await input.handle.evaluate(describeSemanticElement);
    if (descriptor.error || descriptor.kind !== 'input' || JSON.stringify(descriptor.locator) !== JSON.stringify(input.locator)
      || !await input.handle.isVisible() || !await input.handle.isEnabled()) throw new Error('WORKSPACE_STALE_FRAME');
    return input.handle;
  }

  async target(page, id, target) {
    const frame = this.#current;
    const button = frame?.buttons.find(button => button.target === target);
    if (!frame || frame.id !== id || frame.page !== page || frame.url !== page.url()
        || Date.now() - frame.time > 15000 || !button) throw new Error('WORKSPACE_STALE_FRAME');
    for (const child of page.frames()) {
      if (await child.locator(loginSecretSelector).count()) throw new Error('WORKSPACE_SENSITIVE');
    }
    const label = await button.handle.evaluate(element => (element.getAttribute('aria-label') || element.innerText).trim());
    if (label !== target) throw new Error('WORKSPACE_STALE_FRAME');
    const box = await button.handle.boundingBox();
    if (!box || ['x', 'y', 'width', 'height'].some(key => Math.abs(box[key] - button[key]) > 1)) throw new Error('WORKSPACE_STALE_FRAME');
    return button.handle;
  }
}

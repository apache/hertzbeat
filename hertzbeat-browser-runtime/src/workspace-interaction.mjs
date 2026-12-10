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
import { randomUUID, createHash } from 'node:crypto';
import { WorkspaceStream } from './workspace-stream.mjs';
import { describeSemanticElement } from './semantic-element.mjs';
import { describeSemanticFrames } from './semantic-frame.mjs';
import { semanticPageLocator } from './semantic-replay.mjs';
import { credentialFields } from './screenshot.mjs';
import { recordingPagePrivacy } from './recording-credential-privacy.mjs';
import { publicCaptureUrl } from './capture-origin.mjs';

const keys = new Set(['Tab', 'Shift+Tab', 'Enter', 'Backspace', 'Delete', 'Escape', 'ArrowLeft', 'ArrowRight',
  'ArrowUp', 'ArrowDown', 'Home', 'End', 'ControlOrMeta+A']);
const fields = { pointerDown: ['x', 'y'], pointerMove: ['x', 'y'], pointerUp: ['x', 'y'], wheel: ['x', 'y', 'deltaY'],
  text: ['text'], compose: ['text'], key: ['key'], select: ['token', 'value'], pickAssertion: ['x', 'y'], blur: [] };

// Runs in the top document, where deterministic element and text assertions are evaluated.
function assertionAt({ x, y, mask }) {
  const element = document.elementFromPoint(x, y);
  const excluded = 'input,textarea,select,[contenteditable],iframe,frame,object,embed,[role="textbox"]';
  if (!element || element.matches('html,body') || element.closest(excluded)) return null;
  for (const field of document.querySelectorAll(mask)) {
    const box = field.getBoundingClientRect();
    if (x >= box.left && x < box.right && y >= box.top && y < box.bottom) return null;
  }
  const target = {};
  const publicName = name => name && /^[a-zA-Z_][\w-]{0,79}$/.test(name);
  const testId = element.getAttribute('data-testid');
  const selectors = [];
  if (publicName(testId)) selectors.push(`[data-testid="${testId}"]`);
  if (publicName(element.id)) selectors.push('#' + element.id);
  for (const name of [...element.classList].slice(0, 4)) {
    if (publicName(name)) selectors.push('.' + name);
  }
  for (const selector of selectors) {
    if (document.querySelectorAll(selector).length === 1) { target.selector = selector; break; }
  }
  if (element instanceof HTMLElement && !element.querySelector(excluded + ',' + mask)) {
    const text = element.innerText.trim();
    if (text && text.length <= 200 && !/[\u0000-\u001f\u007f\u2028\u2029]/u.test(text)) target.text = text;
  }
  return target.selector || target.text ? target : null;
}

export function validateInteraction(value, viewport) {
  const allowed = fields[value?.type];
  if (!allowed || Object.keys(value).some(key => !['type', 'sequence', 'leaseId', ...allowed].includes(key))) {
    throw new Error('INVALID_WORKSPACE_COMMAND');
  }
  if (allowed.includes('x') && (![value.x, value.y].every(Number.isFinite) || value.x < 0 || value.x > viewport.width
    || value.y < 0 || value.y > viewport.height)) throw new Error('INVALID_WORKSPACE_COMMAND');
  if (allowed.includes('text') && (typeof value.text !== 'string' || value.text.length > 500)
    || value.type === 'wheel' && (!Number.isFinite(value.deltaY) || Math.abs(value.deltaY) > 1440)
    || value.type === 'key' && !keys.has(value.key)
    || value.type === 'select' && (typeof value.token !== 'string' || !/^[a-f0-9-]{36}$/.test(value.token)
      || typeof value.value !== 'string' || value.value.length > 500)) throw new Error('INVALID_WORKSPACE_COMMAND');
}

/** Transient input lane: one lease, monotonic sequence and one receipt, never raw-input history. */
export class WorkspaceInteraction {
  #flow; #recorder; #stream = new WorkspaceStream(); #lease = randomUUID(); #sequence = 0;
  #last; #blocked = false; #selection; #skipUp = false; #pointerDown = false; #ime; #composing = false;
  constructor(flow, recorder) { this.#flow = flow; this.#recorder = recorder; }

  async begin() {
    await this.releaseInput();
    this.rotateLease();
  }

  get leaseId() { return this.#lease; }
  async checkSurface(page, frameId, leaseId) {
    if (leaseId !== this.#lease) throw new Error('WORKSPACE_STALE_FRAME');
    this.assertSettled();
    await this.#stream.currentViewport(page, frameId);
    if (leaseId !== this.#lease) throw new Error('WORKSPACE_STALE_FRAME');
  }
  get inputPending() { return this.#pointerDown || this.#composing || Boolean(this.#selection); }
  assertSettled() {
    if (this.#blocked) throw new Error('WORKSPACE_ACTION_UNCONFIRMED');
    if (this.inputPending) throw new Error('WORKSPACE_BUSY');
  }

  rotateLease() {
    this.#lease = randomUUID(); this.#sequence = 0; this.#last = undefined; this.#blocked = false;
    this.#stream.invalidate();
  }

  async view() {
    const leaseId = this.#lease;
    const frame = await this.#stream.view(this.#flow.page);
    if (leaseId !== this.#lease) throw new Error('WORKSPACE_STALE_FRAME');
    return { frame: { ...frame, leaseId }, selection: this.#publicSelection(frame.id), inputSequence: this.#sequence };
  }

  async command(command, recording) {
    const input = command.interaction;
    // A retired writer cannot release input held by the current writer.
    if (!input || input.leaseId !== this.#lease) throw new Error('WORKSPACE_STALE_FRAME');
    const pick = input.type === 'pickAssertion';
    if (pick && recording) throw new Error('INVALID_WORKSPACE_COMMAND');
    if (pick && this.inputPending) throw new Error('WORKSPACE_BUSY');
    const fingerprint = createHash('sha256').update(JSON.stringify({ frameId: command.frameId, input })).digest('hex');
    try {
      if (input.sequence === this.#sequence && this.#last?.id === command.id && this.#last.fingerprint === fingerprint) {
        if (pick) {
          await this.#stream.currentViewport(this.#flow.page, command.frameId);
          const target = this.#last.assertionTarget;
          return { assertionTarget: recordingPagePrivacy(this.#flow.page)?.contains(target) ? undefined : target };
        }
        if (this.#selection) {
          try { await this.#stream.currentViewport(this.#flow.page, command.frameId); }
          catch { this.#selection = undefined; }
        }
        return { selection: this.#publicSelection(command.frameId) };
      }
      if (this.#blocked || !Number.isSafeInteger(input.sequence) || input.sequence !== this.#sequence + 1) {
        this.#blocked = true;
        throw new Error('WORKSPACE_INPUT_SEQUENCE');
      }
      const viewport = input.type === 'blur' ? undefined : await this.#stream.currentViewport(this.#flow.page, command.frameId);
      validateInteraction(input, viewport);
      let assertionTarget;
      if (pick) {
        const page = this.#flow.page;
        if (publicCaptureUrl(page.url(), true)) {
          assertionTarget = await page.evaluate(assertionAt, { x: input.x, y: input.y, mask: credentialFields })
            .catch(() => { throw new Error('WORKSPACE_STALE_FRAME'); });
        }
        if (recordingPagePrivacy(page)?.contains(assertionTarget)) assertionTarget = undefined;
        await this.#stream.currentViewport(page, command.frameId);
      } else {
        this.#flow.cacheIneligible = true;
        await this.#perform(input, recording, command.frameId);
      }
      this.#sequence = input.sequence;
      this.#last = { id: command.id, fingerprint, assertionTarget };
      return pick ? { assertionTarget } : { selection: this.#publicSelection(command.frameId) };
    } catch (error) {
      if (pick) throw error;
      // Cleanup can complete a gesture that the caller never acknowledged.
      if (recording && this.inputPending) this.#recorder.invalidate();
      await this.releaseInput();
      throw error;
    }
  }

  #publicSelection(frameId) {
    if (!this.#selection || this.#selection.frameId !== frameId) return null;
    const { token, label, options } = this.#selection;
    return { token, label, options };
  }

  async #perform(input, recording, frameId) {
    const page = this.#flow.page;
    switch (input.type) {
      case 'pointerDown':
        await this.#down(input, frameId); this.#pointerDown = true; return;
      case 'pointerMove': return page.mouse.move(input.x, input.y);
      case 'pointerUp':
        this.#pointerDown = false;
        if (this.#skipUp) { this.#skipUp = false; return; }
        await page.mouse.move(input.x, input.y);
        return page.mouse.up();
      case 'wheel':
        await page.mouse.move(input.x, input.y);
        await page.mouse.wheel(0, input.deltaY);
        // A wheel acknowledgement precedes the renderer's scroll. Settle it before a possible immediate Stop.
        await page.locator(':root').evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))),
          undefined, { timeout: 1500 });
        if (recording) await this.#recorder.snapshot();
        return;
      case 'compose':
        this.#ime ??= await page.context().newCDPSession(page);
        await this.#ime.send('Input.imeSetComposition', { text: input.text, selectionStart: input.text.length, selectionEnd: input.text.length });
        this.#composing = true;
        return;
      case 'text':
        await page.keyboard.insertText(input.text);
        this.#composing = false;
        if (recording) await this.#recorder.captureInput();
        return;
      case 'key':
        await page.keyboard.press(input.key);
        if (recording) await this.#recorder.captureInput();
        return;
      case 'select': {
        const selection = this.#selection;
        if (!selection || selection.frameId !== frameId || selection.token !== input.token) throw new Error('WORKSPACE_STALE_FRAME');
        if (!selection.options.some(option => option.value === input.value && !option.disabled)) throw new Error('INVALID_WORKSPACE_COMMAND');
        await semanticPageLocator(page, selection.locator).selectOption(input.value, { timeout: 2500 });
        this.#selection = undefined;
        if (recording) await this.#recorder.captureInput();
        return;
      }
      case 'blur': return this.releaseInput();
      default: throw new Error('INVALID_WORKSPACE_COMMAND');
    }
  }

  async #down(input, frameId) {
    const page = this.#flow.page;
    const privacy = recordingPagePrivacy(page);
    const selection = privacy?.restricted ? undefined : await this.#selectAt(input.x, input.y);
    if (selection && !privacy?.contains(selection)) {
      await page.mouse.click(input.x, input.y);
      await page.keyboard.press('Escape');
      this.#selection = { ...selection, frameId };
      this.#skipUp = true;
    } else {
      this.#selection = undefined;
      await page.mouse.move(input.x, input.y);
      await page.mouse.down();
    }
  }

  async #selectAt(x, y) {
    const page = this.#flow.page;
    for (const frame of [...page.frames()].reverse()) {
      let left = 0, top = 0;
      if (frame !== page.mainFrame()) {
        const owner = await frame.frameElement();
        const box = await owner.boundingBox();
        const border = await owner.evaluate(element => ({ x: element.clientLeft, y: element.clientTop }));
        await owner.dispose();
        if (!box || x < box.x || y < box.y || x > box.x + box.width || y > box.y + box.height) continue;
        if (new URL(frame.url()).origin !== new URL(this.#flow.url ?? page.url()).origin) throw new Error('WORKSPACE_RECORDING_UNSUPPORTED');
        left = box.x + border.x; top = box.y + border.y;
      }
      const handle = await frame.evaluateHandle(position => document.elementFromPoint(position.x, position.y), { x: x - left, y: y - top });
      try {
        if (!await handle.evaluate(element => element instanceof HTMLSelectElement)) return undefined;
        const descriptor = await handle.evaluate(describeSemanticElement);
        const embedding = await frame.evaluate(describeSemanticFrames);
        if (descriptor.error || embedding.error) throw new Error(descriptor.error ?? embedding.error);
        const options = await handle.evaluate(element => [...element.options].map(option => ({ label: option.textContent,
          value: option.value, disabled: option.disabled || option.parentElement?.disabled === true })));
        if (options.length > 100 || options.some(option => option.label.length > 200 || option.value.length > 500)) {
          throw new Error('WORKSPACE_RECORDING_UNSUPPORTED');
        }
        return { token: randomUUID(), label: descriptor.target, options, locator: { ...descriptor.locator,
          ...(embedding.frames.length ? { frames: embedding.frames } : {}) } };
      } finally { await handle.dispose(); }
    }
    return undefined;
  }

  async releaseInput({ stopping = false } = {}) {
    if (stopping && this.#composing) this.#recorder.invalidate();
    await this.#flow.page?.mouse?.up().catch(() => {});
    for (const key of ['Control', 'Meta', 'Alt', 'Shift']) await this.#flow.page?.keyboard?.up(key).catch(() => {});
    await this.#ime?.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 }).catch(() => {});
    this.#composing = false; this.#selection = undefined; this.#skipUp = false; this.#pointerDown = false;
  }

  prepareStop() { if (this.#composing) this.#recorder.invalidate(); }

  async close() {
    await this.releaseInput({ stopping: true });
    await this.#stream.close();
    await this.#ime?.detach().catch(() => {});
    this.#ime = undefined;
  }
}

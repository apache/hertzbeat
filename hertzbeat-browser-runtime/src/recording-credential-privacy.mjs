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
import { once } from 'node:events';
import { guardLoginNetwork } from './login-network.mjs';

const pages = new WeakMap();
const maskSupport = new WeakMap();
export const recordingPagePrivacy = page => pages.get(page);
const unavailable = () => new Error('WORKSPACE_FRAME_UNAVAILABLE');
const snapshotOptions = { computedStyles: ['content', 'background-image', 'text-shadow', 'filter', '-webkit-box-reflect'] };

export function recordingMaskAvailable(page) {
  if (!maskSupport.has(page)) maskSupport.set(page, (async () => {
    let session;
    try {
      session = await page.context().newCDPSession(page);
      const { documents } = await session.send('DOMSnapshot.captureSnapshot', snapshotOptions);
      const { cssVisualViewport } = await session.send('Page.getLayoutMetrics');
      const root = documents[0];
      return Boolean(root?.nodes.backendNodeId[0] && root.layout.bounds.length && root.textBoxes && cssVisualViewport?.scale === 1);
    } catch { return false; }
    finally { await session?.detach().catch(() => {}); }
  })());
  return maskSupport.get(page);
}

// Track even a transient DOM change between the two layout reads. No secret enters this callback.
function watchPaint() {
  let changed = false;
  const width = innerWidth, height = innerHeight, ratio = devicePixelRatio;
  const mark = () => { changed = true; };
  const observer = new MutationObserver(mark);
  const watch = root => {
    observer.observe(root, { attributes: true, characterData: true, childList: true, subtree: true });
    for (const element of root.querySelectorAll('*')) if (element.shadowRoot) watch(element.shadowRoot);
  };
  watch(document);
  const abort = new AbortController();
  for (const type of ['scroll', 'resize', 'input', 'change']) window.addEventListener(type, mark, { capture: true, signal: abort.signal });
  return { width, height, ratio, stable: () => !changed && !observer.takeRecords().length
    && innerWidth === width && innerHeight === height && devicePixelRatio === ratio,
  stop: () => { observer.disconnect(); abort.abort(); } };
}

/** Browser-computed boxes include rendered text, pseudo-elements and transformed controls. Only safe geometry leaves this module. */
function privateLayout(snapshot, metrics, { width, height }, contains) {
  const { strings, documents } = snapshot;
  const { nodes, layout } = documents[0];
  const viewport = metrics.cssVisualViewport;
  const { pageX, pageY, scale } = viewport;
  if (scale !== 1 || ![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 4096)
      || nodes.nodeName.length > 30000 || strings.length > 100000) throw unavailable();
  const names = nodes.nodeName.map(index => strings[index]);
  const masked = new Set();
  const secret = new Set();
  for (let i = 0; i < strings.length; i++) if (contains(strings[i])) secret.add(i);
  // Opaque renderers cannot be inspected for a reflected string. Ordinary same-origin CAPTCHA images and their controls stay operable.
  const opaque = new Set(['INPUT', 'TEXTAREA', 'SELECT', 'CANVAS', 'VIDEO', 'OBJECT', 'EMBED', 'IFRAME', 'FRAME', 'SVG']);
  for (let n = 0; n < names.length; n++) {
    const attrs = nodes.attributes[n];
    if (opaque.has(names[n].toUpperCase()) && !(names[n] === 'INPUT' && attrs.some((key, i) => i % 2 === 0
        && strings[key] === 'type' && ['button', 'submit'].includes(strings[attrs[i + 1]].toLowerCase())))
        || secret.has(nodes.nodeValue[n]) || !['HTML','BODY'].includes(names[n]) && attrs.some(i => secret.has(i))
        || attrs.some((key, i) => i % 2 === 0 && (strings[key] === 'contenteditable'
          || names[n] === 'IMG' && strings[key] === 'src' && /^(?:data|blob):/i.test(strings[attrs[i + 1]])))) masked.add(n);
    if (masked.has(nodes.parentIndex[n])) masked.add(n);
  }
  // Include a reflected value split across adjacent rendered text nodes.
  const texts = layout.text.map(index => strings[index] ?? '');
  const ranges = [];
  let end = 0;
  for (let i = 0; i < texts.length; i++) {
    if (texts[i]) { ranges.push([end, end + texts[i].length, i]); end += texts[i].length; }
  }
  if (end > 2_000_000) throw unavailable();
  const split = contains(texts.join(''), true).sort((a, b) => a[0] - b[0]);
  let match = 0;
  for (const [a, b, i] of ranges) {
    while (match < split.length && split[match][1] <= a) match++;
    if (match < split.length && split[match][0] < b) masked.add(layout.nodeIndex[i]);
  }
  const rects = [];
  const cover = ([x,y,w,h]) => {
    if (![x,y,w,h].every(Number.isFinite)) throw unavailable();
    const left = Math.max(0, Math.floor(x - pageX) - 2), top = Math.max(0, Math.floor(y - pageY) - 2);
    const right = Math.min(width, Math.ceil(x + w - pageX) + 2), bottom = Math.min(height, Math.ceil(y + h - pageY) + 2);
    if (right > left && bottom > top) rects.push([left, top, right - left, bottom - top]);
  };
  const covered = new Set(), effects = new Set();
  for (let i = 0; i < layout.nodeIndex.length; i++) {
    const n = layout.nodeIndex[i], styles = layout.styles[i].map(key => strings[key]);
    if (effects.has(nodes.parentIndex[n]) || styles.slice(2).some(value => value && value !== 'none')) effects.add(n);
    if (!masked.has(n) && !secret.has(layout.text[i]) && !layout.styles[i].some(key => secret.has(key))
        && !/url\(["']?(?:data|blob):/i.test(styles[1])) continue;
    // A shadow or filter can paint text beyond its layout bounds.
    if (effects.has(n)) throw unavailable();
    cover(layout.bounds[i]); covered.add(i);
  }
  documents[0].textBoxes.layoutIndex.forEach((index, i) => { if (covered.has(index)) cover(documents[0].textBoxes.bounds[i]); });
  if (rects.length > 4000) throw unavailable();
  return { documentId: nodes.backendNodeId[0], width, height, pageX, pageY, rects, clean: !secret.size && !split.length };
}

export class RecordingCredentialPrivacy {
  #page; #origin; #network; #session; #originalDocument; #values = []; #submitted; #admitted; #closed = false; #releasing;
  #pendingCapture;
  static async open(page, origin, submitted, admitted) {
    if (pages.has(page)) throw new Error('RECORDING_FILL_UNAVAILABLE');
    const privacy = new RecordingCredentialPrivacy();
    privacy.#page = page; privacy.#origin = origin; privacy.#submitted = submitted; privacy.#admitted = admitted;
    privacy.#session = await page.context().newCDPSession(page);
    try {
      privacy.#originalDocument = (await privacy.#session.send('DOM.getDocument', { depth: 0 })).root.backendNodeId;
      privacy.#network = await guardLoginNetwork(page, origin);
      privacy.#network.restrictOrigin({ recordingAssets: true });
      pages.set(page, privacy);
      page.once('close', () => { privacy.#closed = true; privacy.#values = []; });
      return privacy;
    } catch (error) { await privacy.#session.detach().catch(() => {}); throw error; }
  }
  get restricted() { return Boolean(this.#network); }
  protect(material, submitted) {
    this.#network.protect(material);
    this.#network.requireManualSubmit(submitted);
    this.#values = [...new Set([material.username, material.password].flatMap(value => [value, encodeURIComponent(value)]))];
  }
  contains(value, ranges = false) {
    if (typeof value !== 'string') {
      return value && typeof value === 'object' && Object.values(value).some(item => this.contains(item));
    }
    if (!ranges) return this.#values.some(secret => value.includes(secret));
    const matches = [];
    for (const secret of this.#values) {
      for (let at = value.indexOf(secret); at !== -1; at = value.indexOf(secret, at + 1)) {
        if (matches.length >= 1000) throw unavailable();
        matches.push([at, at + secret.length]);
      }
    }
    return matches;
  }
  check() {
    if (this.#closed || this.#page.isClosed() || !this.#admitted()
        || this.#network && new URL(this.#page.url()).origin !== this.#origin) throw unavailable();
    this.#network?.check();
  }
  block() { this.#closed = true; }
  async #layout(size) {
    this.check();
    const [snapshot, metrics] = await Promise.all([
      this.#session.send('DOMSnapshot.captureSnapshot', snapshotOptions),
      this.#session.send('Page.getLayoutMetrics'),
    ]);
    return privateLayout(snapshot, metrics, size, (value, ranges) => this.contains(value, ranges));
  }
  async capture(options) {
    const controller = new AbortController();
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => { reject(unavailable()); controller.abort(); }, options.timeout ?? 2000);
    });
    try { return await Promise.race([this.#capture(options, controller.signal), timeout]); }
    finally { clearTimeout(timer); }
  }
  async #capture(options, signal) {
    let watcher, raw, pending;
    try {
      // CDP can wait for first paint after the caller expires. Drain that read before starting another.
      while (this.#pendingCapture) {
        this.check();
        await once(this.#pendingCapture, 'finished', { signal });
      }
      signal.throwIfAborted();
      this.check();
      pending = this.#pendingCapture = new EventTarget();
      watcher = await this.#page.evaluateHandle(watchPaint);
      const size = await watcher.evaluate(({ width, height, ratio }) => ({ width, height, ratio }));
      const before = await this.#layout(size);
      // No page CSS, masks or focus changes during the observed interval. Raw pixels stay in this private buffer.
      signal.throwIfAborted();
      raw = Buffer.from((await this.#session.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })).data, 'base64');
      signal.throwIfAborted();
      const after = await this.#layout(size);
      if (JSON.stringify(before) !== JSON.stringify(after) || !await watcher.evaluate(probe => probe.stable())) {
        throw new Error('WORKSPACE_STALE_FRAME');
      }
      const { width, height, rects } = after;
      const { default: sharp } = await import('sharp');
      const image = sharp(raw, { limitInputPixels: 4096 * 4096 });
      const dimensions = await image.metadata();
      if (dimensions.width !== width || dimensions.height !== height) {
        if (dimensions.width !== Math.round(width * size.ratio) || dimensions.height !== Math.round(height * size.ratio)) throw unavailable();
        image.resize(width, height, { fit: 'fill' });
      }
      if (rects.length) {
        const boxes = rects.map(([x,y,w,h]) => `<rect x="${x}" y="${y}" width="${w}" height="${h}"/>`).join('');
        image.composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" fill="#111827">${boxes}</svg>`) }]);
      }
      const safe = await (options.type === 'jpeg' ? image.jpeg({ quality: options.quality ?? 55 }) : image.png()).toBuffer();
      await this.#network?.settleBlocks();
      this.check();
      if (this.#network && after.clean && after.documentId !== this.#originalDocument && this.#submitted()
          && await watcher.evaluate(probe => probe.stable())) {
        signal.throwIfAborted();
        this.check();
        this.#releasing ??= this.#network.dispose();
        await this.#releasing;
        this.check();
        this.#network = undefined;
      }
      return safe;
    } catch (error) {
      if (error?.message === 'WORKSPACE_STALE_FRAME') throw new Error('WORKSPACE_STALE_FRAME');
      throw unavailable();
    }
    finally {
      raw?.fill(0);
      await watcher?.evaluate(probe => probe.stop()).catch(() => {});
      await watcher?.dispose().catch(() => {});
      if (pending) {
        this.#pendingCapture = undefined;
        pending.dispatchEvent(new Event('finished'));
      }
    }
  }
  // Only before the first DOM write. An uncertain or written page keeps its guard until it closes or is clean.
  async abandon() {
    await this.#network?.dispose();
    await this.#session.detach().catch(() => {});
    this.#network = undefined; this.#values = []; this.#closed = true;
    if (pages.get(this.#page) === this) pages.delete(this.#page);
  }
}

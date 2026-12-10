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
import { chmod, lstat, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { browserEgressPolicies } from './browser-egress.mjs';
import { documentOrigin } from './origin-policy.mjs';
import { HiddenPolicyTarget } from './origin-policy-target.mjs';

const failure = () => Object.assign(new Error('DOMAIN_UNVERIFIED'), { code: 'DOMAIN_UNVERIFIED' });

export function managedDocumentPolicy(origins) {
  return { ...browserEgressPolicies, URLAllowlist: [...browserEgressPolicies.URLAllowlist,
    ...origins.map(origin => {
      const canonical = documentOrigin(origin, true), url = new URL(canonical);
      return `${url.protocol}//${url.hostname.startsWith('[') ? '' : '.'}${url.hostname}:${url.port || (url.protocol === 'https:' ? 443 : 80)}`;
    })] };
}

/** Only the worker owns this directory; the browser receives a read-only bind with no writable alias. */
export async function createDocumentPolicyDirectory() {
  const directory = await mkdtemp(join(tmpdir(), 'hertzbeat-document-policy-'));
  await chmod(directory, 0o700);
  let snapshot = managedDocumentPolicy([]), closed = false;
  const write = async origins => {
    if (closed) throw failure();
    const info = await lstat(directory);
    if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== process.getuid() || (info.mode & 0o077)) throw failure();
    const next = managedDocumentPolicy(origins), temporary = join(directory, `next-${randomUUID()}`);
    try {
      await writeFile(temporary, JSON.stringify(next), { mode: 0o600, flag: 'wx' });
      await rename(temporary, join(directory, 'policy.json')); snapshot = next;
    } finally { await rm(temporary, { force: true }); }
  };
  try { await write([]); }
  catch (error) { await rm(directory, { recursive: true, force: true }); throw error; }
  return { directory, write, get snapshot() { return structuredClone(snapshot); },
    async close() { if (!closed) { closed = true; await rm(directory, { recursive: true, force: true }); } } };
}

async function policyAck(page, expected) {
  await page.waitForFunction(value => {
    const all = [];
    const visit = root => { for (const element of root.querySelectorAll('*')) { all.push(element); if (element.shadowRoot) visit(element.shadowRoot); } };
    visit(document);
    const button = all.find(element => element.id === 'reload-policies');
    return button?.disabled === false && Object.entries(value).every(([name, policyValue]) => all.some(element => {
      const row = element.policy;
      return row?.name === name && row.status === 'OK' && row.level === 'mandatory' && row.scope === 'machine'
        && row.source === 'platform' && JSON.stringify(row.value) === JSON.stringify(policyValue);
    }));
  }, expected, { timeout: 11_000, polling: 50 });
}

/** Chromium Page events expose only navigation metadata; Network bodies and headers are never inspected. */
export class NativeDocumentPolicy {
  #browser; #context; #store; #control; #listener; #closed = false;
  #pages = new Map(); #ready = new WeakMap(); #pageListener; #onFailure;
  constructor({ browser, context, store }) { this.#browser = browser; this.#context = context; this.#store = store; }
  get available() { return !this.#closed && this.#browser.isConnected() && this.#control?.available === true; }

  async initialize() {
    this.#control = new HiddenPolicyTarget();
    await this.#control.open(this.#browser);
    if (this.#closed) { await this.#control.close(); throw failure(); }
    await policyAck(this.#control, this.#store.snapshot);
  }
  observe(listener, onFailure) {
    this.#listener = listener; this.#onFailure = onFailure;
    this.#pageListener = page => { void this.ready(page).catch(() => this.#failed()); };
    this.#context.on('page', this.#pageListener);
    for (const page of this.#context.pages()) this.#pageListener(page);
  }
  ready(page) {
    if (!this.#ready.has(page)) this.#ready.set(page, this.#observe(page));
    return this.#ready.get(page);
  }
  #failed() { this.#onFailure?.(); void this.close(); }
  async apply(origins) {
    if (!this.available) throw failure();
    await this.#store.write(origins);
    await this.#control.clickReload();
    await policyAck(this.#control, this.#store.snapshot);
    if (this.#closed) throw failure();
  }

  async #observe(page) {
    if (this.#closed || this.#pages.has(page)) return;
    if (this.#pages.size >= 32) throw failure();
    const session = await this.#context.newCDPSession(page);
    if (this.#closed || page.isClosed()) { await session.detach(); return; }
    const popup = Boolean(await page.opener());
    if (this.#closed || page.isClosed()) { await session.detach(); return; }
    const state = { session, frames: new Map(), popup, closed: false };
    this.#pages.set(page, state);
    const frameState = id => {
      if (state.frames.size >= 256 && !state.frames.has(id)) throw failure();
      if (!state.frames.has(id)) state.frames.set(id, {});
      return state.frames.get(id);
    };
    const safe = action => value => { try { action(value); } catch { this.#failed(); } };
    session.on('Page.frameStartedNavigating', safe(event => {
      const frame = frameState(event.frameId);
      if (frame.entry) frame.entry.url = undefined;
      frame.entry = undefined; frame.blockedLoader = undefined;
      try { frame.startedOrigin = documentOrigin(event.url); } catch { frame.startedOrigin = undefined; }
    }));
    const navigated = frame => {
      const frameId = frame.id, parent = Boolean(frame.parentId), current = frameState(frameId);
      if (!frame.unreachableUrl) { current.entry = undefined; return; }
      let origin;
      try { origin = documentOrigin(frame.unreachableUrl); } catch { return; }
      if (current.blockedLoader === frame.loaderId) return;
      current.blockedLoader = frame.loaderId;
      const entry = { url: frame.unreachableUrl, loaderId: frame.loaderId, identity: {} }; current.entry = entry;
      const isCurrent = () => !this.#closed && !state.closed && !page.isClosed()
        && state.frames.get(frameId) === current && current.entry === entry && Boolean(entry.url);
      this.#listener?.({ identity: entry.identity, page, origin,
        navigation: parent ? 'FRAME' : state.popup ? 'POPUP' : current.startedOrigin && current.startedOrigin !== origin ? 'REDIRECT' : 'TOP',
        // Chromium exposes no loader-atomic frame reload for this error document. Permission may sync,
        // but the user must retry the frame; a generic Page.navigate could restore an abandoned URL.
        isCurrent, canResume: () => !parent,
        discard: () => { entry.url = undefined; },
        resume: async () => {
          if (!isCurrent()) throw failure();
          const tree = await session.send('Page.getFrameTree');
          const find = node => node.frame.id === frameId ? node.frame : (node.childFrames ?? []).map(find).find(Boolean);
          const actual = find(tree.frameTree);
          if (!isCurrent() || actual?.loaderId !== entry.loaderId || actual?.unreachableUrl !== entry.url) throw failure();
          if (!parent) {
            // Chromium retains the original method/body and rejects a changed main-frame loader atomically.
            // A dispatched POST must not become a manual-retry receipt when its document loads slowly.
            await session.send('Page.reload', { loaderId: entry.loaderId });
          } else throw failure();
        } });
    };
    session.on('Page.frameNavigated', safe(event => navigated(event.frame)));
    session.on('Page.frameDetached', event => { state.frames.delete(event.frameId); });
    page.once('close', () => { state.closed = true; state.frames.clear(); this.#pages.delete(page); void session.detach().catch(() => {}); });
    await session.send('Page.enable');
    const tree = await session.send('Page.getFrameTree');
    const scan = node => { navigated(node.frame); for (const child of node.childFrames ?? []) scan(child); };
    scan(tree.frameTree);
  }

  async close() {
    if (this.#closed) return;
    this.#closed = true; this.#context.off('page', this.#pageListener);
    for (const state of this.#pages.values()) { state.closed = true; state.frames.clear(); }
    await Promise.allSettled([...this.#pages.values()].map(state => state.session.detach()));
    this.#pages.clear(); await this.#control?.close().catch(() => {});
  }
}

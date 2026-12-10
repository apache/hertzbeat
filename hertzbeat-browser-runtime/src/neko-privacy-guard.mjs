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

/** A privacy policy boundary on native input; it never reads or forwards control values. */
function installPrivacyDocument(config, describe) {
  if (window[config.control]) return window[config.control].safe();
  const abort = new AbortController();
  let blocked = false;
  const reject = () => {
    if (blocked) return;
    blocked = true;
    try { window[config.binding](config.epoch); } catch { /* Keep blocking even when the pipe has closed. */ }
  };
  const inspect = element => {
    if (!(element instanceof HTMLElement) || element.matches('input[type="hidden" i]')) return;
    if (element.getRootNode() !== document || element.shadowRoot) { reject(); return; }
    if (element.matches('iframe,frame')) {
      try {
        if (element.hasAttribute('credentialless') || element.hasAttribute('sandbox') && !element.sandbox.contains('allow-same-origin')
          || element.src && element.src !== 'about:blank' && new URL(element.src, location.href).origin !== config.origin) reject();
      } catch { reject(); }
      return;
    }
    if (!config.manualOnly && describe(element).error === 'WORKSPACE_RECORDING_LOGIN_REQUIRED') reject();
  };
  const scan = root => {
    inspect(root);
    root.querySelectorAll?.('input,textarea,select,[contenteditable],iframe,frame').forEach(inspect);
    // Shadow controls are outside the supported semantic recorder boundary, including closed roots.
    if (root.querySelectorAll && [...root.querySelectorAll('*')].some(element => element.shadowRoot)) reject();
  };
  const mutations = records => {
    for (const record of records) {
      if (record.type === 'attributes') {
        // Attribute changes cannot erase a credential classification before the next input event.
        if (!config.manualOnly && record.target.matches('input,textarea,select,[contenteditable]')
          && /password|passwd|pwd|secret|token|api.?key|credential|user.?name|e.?mail|account|verification|one.?time|otp|authorization/i.test(record.oldValue ?? '')) reject();
        scan(record.target);
      } else for (const node of record.addedNodes) scan(node);
    }
  };
  const observer = new MutationObserver(mutations);
  observer.observe(document, { subtree: true, childList: true, attributes: true, attributeOldValue: true,
    attributeFilter: ['type', 'autocomplete', 'name', 'id', 'aria-label', 'aria-labelledby', 'placeholder', 'src', 'srcdoc', 'sandbox', 'credentialless'] });
  const capture = event => {
    mutations(observer.takeRecords());
    const element = event.composedPath()[0];
    if (element instanceof Element && (element.getRootNode() !== document
      || ['beforeinput', 'input', 'paste', 'drop'].includes(event.type) && !element.matches('input,textarea,select,[contenteditable]')
      || event.type === 'keydown' && element === document.activeElement && !element.matches('input,textarea,select,[contenteditable],button,a,body,html'))) reject();
    if (element instanceof Element) inspect(element.closest('input,textarea,select,[contenteditable],button,form,label'));
    if (!blocked) return;
    if (event.cancelable) event.preventDefault();
    // IME may emit a non-cancelable input event. Do not let it reach document/application handlers.
    event.stopImmediatePropagation();
    reject();
  };
  for (const type of ['beforeinput', 'keydown', 'paste', 'drop', 'submit', 'input', 'pointerdown', 'click']) {
    window.addEventListener(type, capture, { capture: true, signal: abort.signal });
  }
  const attachShadow = Element.prototype.attachShadow;
  const guardedShadow = function (...args) { reject(); return Reflect.apply(attachShadow, this, args); };
  Element.prototype.attachShadow = guardedShadow;
  window[config.control] = { safe: () => !blocked, stop: () => {
    abort.abort(); observer.disconnect(); delete window[config.control]; delete window[config.binding];
    if (Element.prototype.attachShadow === guardedShadow) Element.prototype.attachShadow = attachShadow;
  } };
  scan(document);
  return !blocked;
}

/** Installs before future document scripts and on current default-world frames of the same Page. */
export class NekoPrivacyGuard {
  #session; #script; #config; #contexts = new Map(); #failed = false; #violation; #stopping;
  #page; #route;
  #navigated; #extraPage;
  async start(page, violation, { manualOnly = false } = {}) {
    this.#violation = violation;
    const epoch = randomUUID().replaceAll('-', '');
    const origin = new URL(page.url()).origin;
    this.#config = { binding: `__hb_native_privacy_${epoch}`, control: `__hb_native_policy_${epoch}`, epoch, origin,
      manualOnly: manualOnly === true };
    try {
      if (page.context().pages().length !== 1) { this.#reject(); throw new Error('WORKSPACE_SENSITIVE'); }
      if (page.frames().some(frame => frame.url() !== 'about:blank' && new URL(frame.url()).origin !== origin)) {
        this.#reject(); throw new Error('WORKSPACE_SENSITIVE');
      }
      this.#page = page;
      this.#navigated = frame => {
        try { if (frame.url() !== 'about:blank' && new URL(frame.url()).origin !== origin) this.#reject(); }
        catch { this.#reject(); }
      };
      this.#extraPage = added => {
        if (added === page) return;
        this.#reject(); void added.close().catch(() => {});
      };
      page.on('framenavigated', this.#navigated);
      page.context().on('page', this.#extraPage);
      this.#route = async route => {
        if (route.request().isNavigationRequest() && new URL(route.request().url()).origin !== origin) {
          // Foreign/OOPIF documents are outside this default-world policy. Stop before they can accept native input.
          this.#reject(); await route.abort('blockedbyclient').catch(() => {});
        } else await route.fallback();
      };
      await page.route('**/*', this.#route);
      const session = this.#session = await page.context().newCDPSession(page);
      session.on('Page.windowOpen', () => this.#reject());
      session.on('Fetch.requestPaused', event => {
        void (async () => {
          const location = event.responseHeaders?.find(header => header.name.toLowerCase() === 'location')?.value;
          if (event.responseStatusCode >= 300 && event.responseStatusCode < 400 && location
            && new URL(location, event.request.url).origin !== origin) {
            // Playwright routes only the first request in a redirect chain; check document redirects before commit too.
            this.#reject(); await session.send('Fetch.failRequest', { requestId: event.requestId, errorReason: 'BlockedByClient' });
          } else await session.send('Fetch.continueRequest', { requestId: event.requestId });
        })().catch(() => this.#reject());
      });
      session.on('Runtime.executionContextCreated', ({ context }) => this.#contexts.set(context.id, context.auxData));
      session.on('Runtime.executionContextDestroyed', ({ executionContextId }) => this.#contexts.delete(executionContextId));
      session.on('Runtime.executionContextsCleared', () => this.#contexts.clear());
      session.on('DOM.shadowRootPushed', ({ root }) => { if (root.shadowRootType !== 'user-agent') this.#reject(); });
      session.on('Runtime.bindingCalled', event => {
        if (event.name === this.#config?.binding && event.payload === epoch && this.#contexts.get(event.executionContextId)?.isDefault) this.#reject();
      });
      await session.send('Page.enable');
      await session.send('Fetch.enable', { patterns: [{ resourceType: 'Document', requestStage: 'Response' }] });
      await session.send('Runtime.enable');
      await session.send('Runtime.addBinding', { name: this.#config.binding });
      const tree = (await session.send('DOM.getDocument', { depth: -1, pierce: true })).root;
      const hasShadow = node => node.shadowRoots?.some(root => root.shadowRootType !== 'user-agent')
        || node.children?.some(hasShadow) || node.contentDocument && hasShadow(node.contentDocument);
      if (hasShadow(tree)) { this.#reject(); throw new Error('WORKSPACE_SENSITIVE'); }
      const source = `(${installPrivacyDocument.toString()})(${JSON.stringify(this.#config)},${describeSemanticElement.toString()})`;
      this.#script = (await session.send('Page.addScriptToEvaluateOnNewDocument', { source })).identifier;
      let installed = 0;
      for (const [contextId, context] of this.#contexts) {
        if (!context?.isDefault) continue;
        const result = await session.send('Runtime.evaluate', { expression: source, contextId, returnByValue: true, timeout: 1000 });
        if (result.exceptionDetails || result.result?.value !== true) { this.#reject(); throw new Error('WORKSPACE_SENSITIVE'); }
        installed++;
      }
      if (!installed || this.#failed) throw new Error('WORKSPACE_SENSITIVE');
    } catch {
      await this.stop();
      throw new Error('WORKSPACE_SENSITIVE');
    }
  }
  #reject() {
    if (this.#failed) return;
    this.#failed = true;
    this.#violation?.();
  }
  stop() {
    if (this.#stopping) return this.#stopping;
    return this.#stopping = this.#detach();
  }
  async #detach() {
    const session = this.#session;
    if (this.#navigated) this.#page.off('framenavigated', this.#navigated);
    if (this.#extraPage) this.#page.context().off('page', this.#extraPage);
    if (this.#route) await this.#page.unroute('**/*', this.#route).catch(() => {});
    this.#route = undefined;
    if (!session) return;
    try {
      await session.send('Fetch.disable');
      if (this.#script) await session.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: this.#script });
      await Promise.allSettled([...this.#contexts].filter(([, context]) => context?.isDefault).map(([contextId]) =>
        session.send('Runtime.evaluate', { expression: `window[${JSON.stringify(this.#config.control)}]?.stop()`, contextId, timeout: 1000 })));
      await session.send('Runtime.removeBinding', { name: this.#config.binding });
    } catch { /* A closed scope still needs the owned CDP session detached. */ }
    finally { await session.detach().catch(() => {}); this.#session = undefined; this.#contexts.clear(); }
  }
}

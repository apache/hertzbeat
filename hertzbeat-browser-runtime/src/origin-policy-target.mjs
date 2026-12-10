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
const failure = () => Object.assign(new Error('DOMAIN_UNVERIFIED'), { code: 'DOMAIN_UNVERIFIED' });

/** A windowless Chromium target. It never becomes a business Page or receives user input. */
export class HiddenPolicyTarget {
  #root; #contextId; #targetId; #sessionId; #next = 0; #pending = new Map(); #closed = false; #receive;
  get available() { return !this.#closed && Boolean(this.#sessionId); }

  async open(browser) {
    try {
      this.#root = await browser.newBrowserCDPSession();
      if (this.#closed) throw failure();
      this.#contextId = (await this.#root.send('Target.createBrowserContext', { disposeOnDetach: true })).browserContextId;
      if (this.#closed) throw failure();
      this.#targetId = (await this.#root.send('Target.createTarget', {
        url: 'chrome://policy', browserContextId: this.#contextId, background: true, hidden: true,
      })).targetId;
      if (this.#closed) throw failure();
      const info = (await this.#root.send('Target.getTargetInfo', { targetId: this.#targetId })).targetInfo;
      if (info.type !== 'other' || !browser.isConnected()) throw failure();
      let window;
      try { window = await this.#root.send('Browser.getWindowForTarget', { targetId: this.#targetId }); }
      catch { if (!browser.isConnected()) throw failure(); }
      if (window?.windowId !== undefined) throw failure();
      this.#sessionId = (await this.#root.send('Target.attachToTarget', { targetId: this.#targetId, flatten: false })).sessionId;
      this.#receive = event => {
        if (event.sessionId !== this.#sessionId) return;
        let value;
        try { value = JSON.parse(event.message); } catch { void this.close(); return; }
        const pending = this.#pending.get(value.id);
        if (!pending) return;
        this.#pending.delete(value.id); clearTimeout(pending.timer);
        if (value.error) pending.reject(failure()); else pending.resolve(value.result);
      };
      this.#root.on('Target.receivedMessageFromTarget', this.#receive);
      await this.#send('Runtime.enable');
      if (this.#closed) throw failure();
    } catch { await this.close(); throw failure(); }
  }

  async #send(method, params = {}, timeoutMs = 2000) {
    if (!this.available || this.#pending.size >= 32) throw failure();
    const id = ++this.#next;
    const receipt = new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.#pending.delete(id); reject(failure()); }, timeoutMs);
      this.#pending.set(id, { resolve, reject, timer });
    });
    try {
      const [, result] = await Promise.all([this.#root.send('Target.sendMessageToTarget', {
        sessionId: this.#sessionId, message: JSON.stringify({ id, method, params }),
      }), receipt]);
      return result;
    } catch {
      const pending = this.#pending.get(id);
      if (pending) { this.#pending.delete(id); clearTimeout(pending.timer); pending.reject(failure()); }
      throw failure();
    }
  }

  async evaluate(fn, argument, timeoutMs = 2000) {
    const result = await this.#send('Runtime.evaluate', {
      expression: `(${fn.toString()})(${JSON.stringify(argument) ?? ''})`, returnByValue: true, awaitPromise: true,
    }, timeoutMs);
    if (result?.exceptionDetails || !result?.result) throw failure();
    return result.result.value;
  }

  async clickReload() {
    await this.evaluate(() => {
      const all = [];
      const visit = root => { for (const element of root.querySelectorAll('*')) { all.push(element); if (element.shadowRoot) visit(element.shadowRoot); } };
      visit(document);
      const button = all.find(element => element.id === 'reload-policies');
      if (!button || button.disabled) throw Error('POLICY_NOT_READY');
      button.click();
    });
  }

  async waitForFunction(fn, argument, { timeout }) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      if (await this.evaluate(fn, argument, Math.max(1, Math.min(2000, deadline - Date.now())))) return;
      await new Promise(resolve => setTimeout(resolve, Math.min(50, Math.max(0, deadline - Date.now()))));
    }
    throw failure();
  }

  async close() {
    this.#closed = true;
    for (const pending of this.#pending.values()) { clearTimeout(pending.timer); pending.reject(failure()); }
    this.#pending.clear();
    const root = this.#root, targetId = this.#targetId, contextId = this.#contextId;
    this.#root = undefined; this.#targetId = undefined; this.#contextId = undefined; this.#sessionId = undefined;
    if (!root) return;
    if (this.#receive) root.off('Target.receivedMessageFromTarget', this.#receive);
    let timer;
    try {
      await Promise.race([Promise.allSettled([
        ...(targetId ? [root.send('Target.closeTarget', { targetId })] : []),
        ...(contextId ? [root.send('Target.disposeBrowserContext', { browserContextId: contextId })] : []),
        root.detach(),
      ]), new Promise(resolve => { timer = setTimeout(resolve, 2000); })]);
    } finally { clearTimeout(timer); }
  }
}

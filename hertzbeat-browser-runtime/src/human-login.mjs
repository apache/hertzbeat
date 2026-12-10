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
import { WorkspaceFrame } from './workspace-frame.mjs';
import { randomUUID } from 'node:crypto';
import { configuredOrigin } from './target-scope.mjs';
import { guardLoginNetwork } from './login-network.mjs';
import { authenticated } from './auth-session.mjs';
import { verificationCodeSelector } from './login-fields.mjs';
import { assertLoginValuesAbsent, sanitizeLoginValues } from './login-privacy.mjs';

const SAFE_ERRORS = new Set(['INVALID_WORKSPACE_COMMAND', 'WORKSPACE_BUSY', 'WORKSPACE_SENSITIVE',
  'WORKSPACE_HUMAN_CONTROL_REQUIRED', 'WORKSPACE_ACTION_UNCONFIRMED', 'AUTH_FORM_UNSUPPORTED',
  'AUTH_SUCCESS_NOT_CONFIRMED', 'AUTH_STALE_CONTROL', 'login_sensitive_content', 'login_network_origin_blocked',
  'credential_origin_mismatch', 'login_timeout', 'runtime_cancelled']);

/** Main-frame POST forms and read-only page images in the executor's existing browser. */
export class HumanLogin {
  #page; #config; #network; #values = new Set(); #fields = new Map(); #submit;
  #held = false; #busy = false; #resumed = false; #deadline; #used = new Set(); #frame = new WorkspaceFrame();
  static async open(page, config) {
    const auth = new HumanLogin(page, config);
    auth.#network = config.network ?? await guardLoginNetwork(page, config.origin);
    auth.#network.restrictOrigin();
    auth.#network.protectValues([...auth.#values]);
    return auth;
  }
  constructor(page, config) {
    if (!Number.isSafeInteger(config.timeoutMs) || config.timeoutMs < 1 || config.timeoutMs > 120_000
      || typeof config.readyText !== 'string' || !config.readyText.trim() || configuredOrigin(page.url()) !== config.origin) throw new Error('AUTH_FORM_UNSUPPORTED');
    this.#page = page;
    this.#config = {origin:config.origin,readyText:config.readyText,cancelled:config.cancelled,cancellationOwnsPage:config.cancellationOwnsPage};
    this.#deadline = Date.now() + config.timeoutMs;
    for (const handle of config.handles ?? []) this.#used.add(handle);
    for (const value of config.values ?? []) if (typeof value === 'string' && value.length) this.#values.add(value);
    this.privacy = { check: async () => {
      this.#check();
      await assertLoginValuesAbsent(this.#page, [...this.#values]);
    } };
    page.context().once('close', () => this.#values.clear());
  }
  #check() {
    if (this.#config.cancelled?.()) throw new Error('runtime_cancelled');
    if (!this.#resumed && Date.now() >= this.#deadline) throw new Error('login_timeout');
    if (this.#page.isClosed() || configuredOrigin(this.#page.url()) !== this.#config.origin
      || this.#page.context().pages().some(page => page !== this.#page && !page.isClosed())) throw new Error('credential_origin_mismatch');
    this.#network?.check();
  }
  async command(command) {
    if (this.#busy) throw new Error('WORKSPACE_BUSY');
    if (['record','stop','tap','input'].includes(command.action)) throw new Error('WORKSPACE_SENSITIVE');
    this.#busy = true;
    try {
      this.#check();
      if (command.action === 'take') { this.#held = true; await this.#refresh(); return this.#snapshot(); }
      if (!this.#held) throw new Error('WORKSPACE_HUMAN_CONTROL_REQUIRED');
      if (command.action === 'release') {
        await sanitizeLoginValues(this.#page, [...this.#values], [...this.#used]);
        this.#held = false; await this.#clear();
        return { authentication: {state:'pending',fields:[]} };
      }
      if (command.action === 'frame') return {...this.#snapshot(),frame:await this.#frame.capture(this.#page,false)};
      if (command.action === 'authInput') {
        if (typeof command.value !== 'string' || !command.value.length || command.value.length > 500) throw new Error('INVALID_WORKSPACE_COMMAND');
        const field = this.#fields.get(command.target);
        if (!field) throw new Error('AUTH_STALE_CONTROL');
        await this.#validate(field.handle, field.kind);
        this.#used.add(field.handle);
        this.#values.add(command.value);
        this.#network.protectValues([...this.#values]);
        await this.#act(() => field.handle.fill(command.value, {timeout:this.#remaining()}));
        return this.#snapshot();
      }
      if (command.action === 'authSubmit') {
        if (!this.#submit) throw new Error('AUTH_FORM_UNSUPPORTED');
        for (const field of this.#fields.values()) await this.#validate(field.handle, field.kind);
        await this.#validate(this.#submit);
        await this.#act(() => this.#submit.click({timeout:this.#remaining()}));
        await this.#refresh();
        return this.#snapshot();
      }
      if (command.action === 'resume') {
        if (!await authenticated(this.#page, {loginUrl:this.#config.origin,readyText:this.#config.readyText})
          || await this.#page.locator(verificationCodeSelector).filter({ visible: true }).count()) throw new Error('AUTH_SUCCESS_NOT_CONFIRMED');
        await sanitizeLoginValues(this.#page, [...this.#values], [...this.#used]);
        await this.privacy.check();
        this.#resumed = true; this.#held = false;
        await Promise.allSettled([...this.#used].map(handle => handle.dispose())); this.#used.clear();
        await this.#clear();
        return {authentication:{state:'resumed',fields:[]}};
      }
      throw new Error('INVALID_WORKSPACE_COMMAND');
    } catch (error) {
      if (['login_timeout','runtime_cancelled','credential_origin_mismatch','login_network_origin_blocked','login_sensitive_content'].includes(error.message))
        await this.#closePage();
      throw new Error(SAFE_ERRORS.has(error.message) ? error.message : 'WORKSPACE_ACTION_UNCONFIRMED');
    }
    finally { this.#busy = false; }
  }
  get resumed() { return this.#resumed; }
  get expiresAt() { return this.#deadline; }
  async #closePage() {
    if (!this.#config.cancellationOwnsPage?.()) await this.#page.close().catch(() => {});
  }
  #remaining() { return Math.max(1, Math.min(3000, this.#deadline - Date.now())); }
  async #act(action) {
    try { await action(); this.#check(); }
    catch (error) {
      await this.#closePage();
      throw new Error(SAFE_ERRORS.has(error.message) ? error.message : 'WORKSPACE_ACTION_UNCONFIRMED');
    }
  }
  async #clear() {
    await this.#frame.clear();
    await Promise.allSettled([...this.#fields.values()].filter(field => !this.#used.has(field.handle)).map(field => field.handle.dispose()));
    await this.#submit?.dispose().catch(() => {});
    this.#fields.clear(); this.#submit = undefined;
  }
  async #refresh() {
    await this.#clear(); this.#check();
    if (await authenticated(this.#page, {loginUrl:this.#config.origin,readyText:this.#config.readyText})
      && !await this.#page.locator(verificationCodeSelector).filter({ visible: true }).count()) return;
    const form = this.#page.locator('form:visible');
    if (await form.count() === 0) return;
    if (await form.count() !== 1) throw new Error('AUTH_FORM_UNSUPPORTED');
    const selectors = {
      account: `input:is([autocomplete="username" i],[type="email" i]):not(${verificationCodeSelector})`,
      password: `input[type="password" i]:not(${verificationCodeSelector})`,
      code: verificationCodeSelector
    };
    for (const [kind, selector] of Object.entries(selectors)) {
      const field = form.locator(selector).filter({ visible: true });
      if (await field.count() > 1) throw new Error('AUTH_FORM_UNSUPPORTED');
      if (await field.count() === 1) {
        const handle = await field.elementHandle();
        await this.#validate(handle, kind);
        const known = await handle.evaluate((element, values) => !element.value || values.includes(element.value), [...this.#values]);
        if (!known) throw new Error('login_sensitive_content');
        this.#fields.set(randomUUID(), {kind,handle});
      }
    }
    const submit = form.locator('button[type="submit" i]:visible,button:not([type]):visible,input[type="submit" i]:visible');
    if (!this.#fields.size || await submit.count() !== 1) throw new Error('AUTH_FORM_UNSUPPORTED');
    this.#submit = await submit.elementHandle(); await this.#validate(this.#submit);
  }
  async #validate(handle, kind) {
    if (!handle || !await handle.isVisible() || !await handle.isEnabled()) throw new Error('AUTH_STALE_CONTROL');
    const valid = await handle.evaluate((element, {origin,kind,codeSelector}) => {
      const form = element.form;
      const target = element.getAttribute('formtarget') || form?.target || '';
      const isCode = element.matches(codeSelector);
      const expected = !kind || kind === 'password' && !isCode && element.type === 'password'
        || kind === 'account' && !isCode && (element.autocomplete === 'username' || element.type === 'email')
        || kind === 'code' && isCode && ['text','tel','number','password','email','search'].includes(element.type);
      return expected && element.isConnected && !element.readOnly && form?.method.toLowerCase() === 'post'
        && new URL(element.getAttribute('formaction') || form.action, location.href).origin === origin
        && ['', '_self'].includes(target)
        && (element.getAttribute('formmethod') || form.method).toLowerCase() === 'post';
    }, {origin:this.#config.origin,kind,codeSelector:verificationCodeSelector});
    if (!valid) throw new Error('AUTH_FORM_UNSUPPORTED');
  }
  #snapshot() {
    return {authentication:{state:this.#fields.size ? 'input':'check',
      fields:[...this.#fields].map(([id,field]) => ({id,kind:field.kind})), canSubmit:Boolean(this.#submit)}};
  }
}

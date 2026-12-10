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
import { manualHandles } from './login.mjs';
import { validateLoginHandles } from './login-discovery.mjs';
import { verificationCodeSelector } from './login-fields.mjs';
import { RecordingCredentialPrivacy } from './recording-credential-privacy.mjs';

const formError = () => new Error('RECORDING_FILL_FORM_UNAVAILABLE');
const stale = () => new Error('RECORDING_FILL_STALE');
const unavailable = () => new Error('RECORDING_FILL_UNAVAILABLE');
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const labelKeys = ['usernameLabel', 'passwordLabel', 'submitLabel'];

export function recordingFillOrigin(command, deadline) {
  if (!command || command.type !== 'recordingFill' || typeof command.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(command.id) || command.deadline !== deadline
      || !Number.isSafeInteger(deadline) || Date.now() >= deadline || !['ai', 'manual'].includes(command.loginMode)
      || Object.keys(command).some(key => !['id','type','deadline','origin','loginMode','frameId','leaseId',...labelKeys].includes(key))) throw unavailable();
  if (!uuid.test(command.frameId) || !uuid.test(command.leaseId)) throw stale();
  for (const key of labelKeys) {
    const value = command[key];
    if (command.loginMode === 'ai' && value === undefined) continue;
    if (typeof value !== 'string' || !value.trim() || value.length > 500 || /[\x00-\x1f\x7f]/.test(value)) throw formError();
  }
  let url;
  try { url = new URL(command.origin); } catch { throw unavailable(); }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.hash || url.search
      || typeof command.origin !== 'string' || !/^https?:\/\/[^/?#]+\/?$/.test(command.origin)) throw unavailable();
  return url.origin;
}

async function structuralHandles(page) {
  const frame = page.mainFrame(), handles = [];
  const dispose = () => Promise.allSettled(handles.map(handle => handle.dispose()));
  try {
    const password = page.locator('input[type="password" i]:visible').filter({ visible: true });
    if (await password.count() !== 1) throw formError();
    const pass = await password.elementHandle({ timeout: 1500 }); handles.push(pass);
    const form = await pass.evaluateHandle(el => el.form);
    handles.push(form);
    const scope = form.asElement() ? page.locator('form:has(input[type="password" i]:visible)') : page;
    const find = async selector => {
      const locator = scope.locator(selector).filter({ visible: true });
      if (await locator.count() !== 1) throw formError();
      const handle = await locator.elementHandle({ timeout: 1500 }); handles.push(handle);
      return { handle, frame };
    };
    return { password: { handle: pass, frame },
      account: await find(`input:is(:not([type]),[type="text" i],[type="tel" i],[type="email" i]):not(${verificationCodeSelector})`),
      submit: await find('button:not([type="reset" i]),input:is([type="button" i],[type="submit" i]),[role="button"]'), dispose };
  } catch (error) { await dispose(); throw error; }
}

// One synchronous DOM operation. Native setters notify ordinary input listeners without focusing, blurring or activating controls.
function inspectForm(account, { password, submit, origin, codeSelector, material, verify }) {
  const live = () => location.origin === origin && [account,password,submit].every(el => el?.isConnected && el.ownerDocument === document
    && el.getRootNode() === document && !el.matches(':disabled,[aria-disabled="true"]') && el.getClientRects().length);
  const valid = () => live() && account instanceof HTMLInputElement && password instanceof HTMLInputElement
    && ['text','email','tel'].includes(account.type) && !account.matches(codeSelector) && password.type === 'password'
    && !account.readOnly && !password.readOnly && account.form === password.form
    && (submit.form ?? submit.closest('form')) === password.form
    && (submit.matches('button:not([type="reset" i]),input:is([type="button" i],[type="submit" i]),[role="button"]'))
    && (!submit.closest('a[href]') || new URL(submit.closest('a[href]').href).origin === origin)
    && (!(submit.type === 'submit' && submit.form) || (submit.formMethod && submit.hasAttribute('formmethod') ? submit.formMethod : submit.form.method) === 'post'
      && new URL(submit.getAttribute('formaction') || submit.form.action, document.baseURI).origin === origin
      && ['', '_self'].includes(submit.getAttribute('formtarget') ?? submit.form.target));
  if (!live()) return 'stale';
  if (!valid()) return 'form';
  if (verify) return account.value === material.username && password.value === material.password ? 'filled' : 'uncertain';
  if (account.value || password.value) return 'populated';
  if (!material) return 'empty';
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  function write(el, value) {
    set.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  }
  write(account, material.username);
  if (!valid() || account.value !== material.username || password.value) return 'uncertain';
  write(password, material.password);
  return valid() && account.value === material.username && password.value === material.password ? 'filled' : 'uncertain';
}

export async function fillCredentialForm({ page, origin, command, release, check, recorder, admitted, expiresAt }) {
  let selected, privacy, writing = false;
  try {
    try { selected = await (command.loginMode === 'manual' ? manualHandles(page, command) : structuralHandles(page)); }
    catch { throw formError(); }
    const account = selected.account.handle;
    const fields = { password: selected.password.handle, submit: selected.submit.handle,
      origin, codeSelector: verificationCodeSelector };
    const inspect = async () => {
      await check();
      const result = await account.evaluate(inspectForm, fields).catch(() => 'stale');
      if (result === 'stale') throw stale();
      if (result === 'populated') throw new Error('RECORDING_FILL_NOT_EMPTY');
      if (result !== 'empty') throw formError();
      try { await validateLoginHandles(page, selected, origin); } catch { throw formError(); }
      await check();
    };
    await inspect();
    privacy = await RecordingCredentialPrivacy.open(page, origin, () => {
      const auth = recorder.progress().recordingAuthentication;
      return auth?.state === 'complete' && auth.actions?.some(action => ['submit','buttonClick'].includes(action));
    }, admitted);
    await inspect();
    let timer, closed;
    const expired = new Promise((_, reject) => {
      closed = () => reject(stale());
      page.once('close', closed);
      timer = setTimeout(closed, Math.max(1, expiresAt - Date.now()));
    });
    let result;
    try { result = await Promise.race([release({ origin, frameOrigin: new URL(selected.account.frame.url()).origin }), expired]); }
    finally { clearTimeout(timer); page.off('close', closed); }
    if (!result || ![result.username, result.password].every(v => typeof v === 'string' && v.length && v.length <= 500)) throw unavailable();
    const material = { username: result.username, password: result.password };
    await inspect();
    privacy.protect(material, () => recorder.credentialSubmitted);
    // Qualify the private paint path with the actual literals before either value can reach a control.
    await privacy.capture({ type: 'jpeg' });
    await inspect();
    await recorder.markCredentialForm(page, { account, ...fields });
    writing = true;
    await check();
    privacy.check();
    if (await account.evaluate(inspectForm, { ...fields, material }) !== 'filled') throw stale();
    await check();
    if (await account.evaluate(inspectForm, { ...fields, material, verify: true }) !== 'filled') throw stale();
    await check();
    privacy.check();
    recorder.confirmCredentialFill();
  } catch (error) {
    if (writing) {
      // An interrupted or partially filled page is never returned to the workspace. The network guard stays installed.
      privacy.block();
      await page.context().close().catch(() => {});
      throw new Error('RECORDING_FILL_UNCONFIRMED');
    }
    await privacy?.abandon().catch(() => {});
    const code = error?.message;
    throw new Error(['RECORDING_FILL_FORM_UNAVAILABLE','RECORDING_FILL_NOT_EMPTY','RECORDING_FILL_STALE'].includes(code)
      ? code : 'RECORDING_FILL_UNAVAILABLE');
  } finally { await selected?.dispose().catch(() => {}); }
}

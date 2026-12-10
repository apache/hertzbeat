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
/** Installed source is owned code; values enter the binding only after control classification. */
export function installSemanticDocument(config, describe, installGestures, describeFrames, parameterizedUrl, publicCaptureUrl, authenticationAction) {
  const abort = new AbortController();
  const documentId = [...crypto.getRandomValues(new Uint32Array(4))].join('-');
  let sequence = 0;
  let active = true;
  let authenticationReadySent = false;
  let authenticationCheckQueued = false;
  const captureOrigins = new Set(config.captureOrigins ?? []);
  const foreign = () => location.origin !== config.origin;
  const opaque = () => {
    if (!config.manualOnly) return false;
    try {
      const top = window.top.location;
      return (foreign() && !(config.originAware && captureOrigins.has(location.origin) && publicCaptureUrl(location.href)))
        || top.origin !== location.origin
        || (/[?#]/.test(location.href) || /[?#]/.test(top.href))
          && !(window === window.top && !foreign() && publicCaptureUrl(location.href, true));
    } catch { return true; }
  };
  const send = data => {
    if (!active || opaque() && data.kind !== 'ready') return;
    try { window[config.binding](JSON.stringify({ epoch: config.epoch, documentId, sequence: sequence++, ...data })); }
    catch { active = false; abort.abort(); }
  };
  const reject = error => {
    // A manual-only recording may include human login, but never copies a private control's value.
    if (config.manualOnly && ['WORKSPACE_RECORDING_LOGIN_REQUIRED', 'WORKSPACE_RECORDING_OPAQUE'].includes(error)) return;
    send({ kind: 'unsupported', error }); active = false; abort.abort();
  };
  const embedding = () => {
    const result = describeFrames();
    if (result.error || result.frames.some(frame => parameterizedUrl(frame.name))) throw new Error('WORKSPACE_RECORDING_UNSUPPORTED');
    return result.frames;
  };
  const privateControls = new WeakSet();
  const privateKinds = new WeakMap();
  const privateForms = new WeakSet();
  let guidedForm;
  const remember = element => {
    if (opaque()) return;
    if (element instanceof HTMLInputElement && element.type === 'hidden') return;
    if (element instanceof HTMLElement && describe(element).error === 'WORKSPACE_RECORDING_LOGIN_REQUIRED') {
      privateControls.add(element);
      if (!privateKinds.has(element)) privateKinds.set(element, authenticationAction(element));
      if (element.closest('form')) privateForms.add(element.closest('form'));
    }
  };
  if (!opaque()) document.querySelectorAll('input,textarea,select,[contenteditable]').forEach(remember);
  const rememberMutations = records => {
    if (opaque()) return;
    for (const item of records) {
      if (item.type === 'attributes'
        && ['type', 'autocomplete', 'name', 'id', 'aria-label'].includes(item.attributeName)
        && /password|passwd|pwd|secret|token|api.?key|credential|user.?name|e.?mail|account|verification|captcha|one.?time|otp|authorization/i.test(item.oldValue ?? '')) {
        privateControls.add(item.target);
        if (item.target.closest('form')) privateForms.add(item.target.closest('form'));
      }
      if (item.target instanceof HTMLElement) remember(item.target);
    }
  };
  const observer = new MutationObserver(records => {
    rememberMutations(records);
    scheduleAuthenticationCheck();
  });
  observer.observe(document, { subtree: true, childList: true, attributes: true, attributeOldValue: true,
    attributeFilter: ['type', 'autocomplete', 'name', 'id', 'aria-label', 'style', 'class', 'hidden', 'role', 'title'] });
  const listen = (type, callback) => document.addEventListener(type, event => {
    if (!opaque()) callback(event);
  }, { capture: true, signal: abort.signal });
  const target = actual => {
    if (opaque()) return { error: 'WORKSPACE_RECORDING_OPAQUE' };
    rememberMutations(observer.takeRecords());
    if (guidedForm) return { error: 'WORKSPACE_RECORDING_LOGIN_REQUIRED' };
    if (actual === document.documentElement) return { ...describe(actual), element: actual };
    const element = actual?.closest('button,[role="button"],a[href],input,textarea,select,label,[contenteditable]')
      ?? actual?.closest('[data-testid],[id]');
    if (!element) return { error: 'WORKSPACE_RECORDING_UNSUPPORTED' };
    if (privateControls.has(element) || privateForms.has(element.closest('form'))) {
      return { error: 'WORKSPACE_RECORDING_LOGIN_REQUIRED' };
    }
    // The initial foreign-origin slice never reads form descriptors or values.
    if (foreign() && element.matches('input,textarea,select,label,[contenteditable]')) return { error: 'WORKSPACE_RECORDING_OPAQUE' };
    const descriptor = describe(element);
    if (parameterizedUrl(descriptor.target) || parameterizedUrl(descriptor.locator?.name)) {
      return { error: 'WORKSPACE_RECORDING_UNSUPPORTED' };
    }
    return { ...descriptor, element };
  };
  const emit = step => {
    if (opaque() || foreign() && !['tap', 'scroll'].includes(step.type)) return;
    try {
      const frames = embedding();
      if (frames.length) {
        step.locator = { ...step.locator, frames };
        if (step.destination) step.destination = { ...step.destination, frames };
      }
      send({ kind: 'step', step });
    } catch { reject('WORKSPACE_RECORDING_UNSUPPORTED'); }
  };
  const gestures = installGestures({ listen, describe: target, emit, reject });
  const control = descriptor => {
    if (opaque() || foreign()) return;
    if (descriptor.error) { reject(descriptor.error); return; }
    const { element, kind, locator } = descriptor;
    const step = { type: kind, target: descriptor.target, locator };
    if (kind === 'input' || kind === 'select') {
      const value = element.isContentEditable ? element.textContent : element.value;
      if (value.length > 500 || parameterizedUrl(value)) { reject('WORKSPACE_RECORDING_UNSUPPORTED'); return; }
      step.value = value;
    } else if (kind === 'check') step.checked = element.checked;
    else return;
    emit(step);
  };
  const stop = () => {
    gestures.flush();
    active = false; abort.abort(); observer.disconnect();
    delete window[config.control]; delete window[config.binding];
    return { documentId, sequence };
  };
  window[config.control] = { stop, credentialForm: (expected, account, password, submit) => {
    if (!active || !config.manualOnly || opaque() || window !== window.top || foreign() || expected !== documentId
        || ![account, password, submit].every(el => el?.isConnected && el.ownerDocument === document)) return false;
    guidedForm = { account, password, submit, submitted: false };
    for (const el of [account, password, submit]) privateControls.add(el);
    privateKinds.set(account, 'username'); privateKinds.set(password, 'password');
    if (password.form) privateForms.add(password.form);
    authenticationReadySent = false;
    return true;
  }, verify: (expectedDocument, origin) => active && expectedDocument === documentId
    && origin === location.origin && window === window.top && publicCaptureUrl(location.href), grant: (expectedDocument, origin) => {
    if (!active || !config.originAware || expectedDocument !== documentId || origin !== location.origin
      || window !== window.top || !publicCaptureUrl(location.href)) return false;
    captureOrigins.add(origin);
    return true;
  }, handoff: () => active && !opaque() ? { documentId, sequence, settled: gestures.settled } : null,
  marker: () => { gestures.flush(); return { documentId, sequence }; }, capture: () => {
    if (active && !opaque() && document.hasFocus() && document.activeElement?.matches('input,textarea,select,[contenteditable]')) {
      control(target(document.activeElement));
    }
  } };
  try { send({ kind: 'ready', frames: opaque() ? [] : embedding() }); }
  catch { reject('WORKSPACE_RECORDING_UNSUPPORTED'); }
  const privateInteraction = (error, event) => {
    if (config.manualOnly && error === 'WORKSPACE_RECORDING_LOGIN_REQUIRED' && window === window.top && !foreign()) {
      authenticationReadySent = false;
      const element = event?.target instanceof Element
        ? event.target.closest('input,textarea,select,[contenteditable],button,[role="button"]') : undefined;
      const input = ['input', 'change'].includes(event?.type) && element?.matches('input,textarea,select,[contenteditable]');
      let action;
      if (input) {
        action = privateKinds.get(element) ?? authenticationAction(element);
        if (action) privateKinds.set(element, action);
      } else if (element) {
        const nativeButton = element instanceof HTMLButtonElement
          || element instanceof HTMLInputElement && ['button', 'image', 'reset', 'submit'].includes(element.type);
        const button = nativeButton || element.matches('[role="button"]');
        const submit = nativeButton && ['image', 'submit'].includes(element.type);
        if (event.type === 'click' && button && (!guidedForm || guidedForm.submit === element)) action = submit ? 'submit' : 'buttonClick';
        // Guided sign-in waits for activation of its selected button, including the click from native Enter submission.
        else if (!guidedForm && event.type === 'keydown' && event.key === 'Enter' && element.closest('form') && (!button || submit)) action = 'submit';
      }
      if (guidedForm && ['submit', 'buttonClick'].includes(action)) guidedForm.submitted = true;
      send({ kind: 'authentication', ...(action ? { action } : {}) });
    }
    reject(error);
  };
  // This is only a capture boundary, never proof of authentication. No control values are read.
  const notifyAuthenticationReady = () => {
    if (!active || !config.manualOnly || window !== window.top || foreign()) return;
    if (guidedForm && !guidedForm.submitted) return;
    if (document.readyState === 'loading' || opaque() || document.querySelector('iframe,frame')) {
      authenticationReadySent = false; return;
    }
    const candidates = document.querySelectorAll('input,textarea,select,[contenteditable],[role="dialog"],[id*="captcha" i],[class*="captcha" i],[id*="verification" i],[class*="verification" i],[id*="two-factor" i],[class*="two-factor" i],[id*="qr" i],[class*="qr" i],[aria-label],[title]');
    for (const element of candidates) {
      if (!element.getClientRects().length || getComputedStyle(element).visibility === 'hidden') continue;
      if (privateControls.has(element) || privateForms.has(element.closest('form'))
          || describe(element).error === 'WORKSPACE_RECORDING_LOGIN_REQUIRED' || element.getAttribute('role') === 'dialog'
          || /captcha|verification.?code|two.factor|scan.?qr|qr.?code/i.test([
            element.id, element.className, element.getAttribute('aria-label'), element.getAttribute('title')
          ].filter(value => typeof value === 'string').join(' '))) { authenticationReadySent = false; return; }
    }
    if (!authenticationReadySent) {
      guidedForm = undefined;
      authenticationReadySent = true;
      send({ kind: 'authentication-ready' });
    }
  };
  function scheduleAuthenticationCheck() {
    if (!active || !config.manualOnly || authenticationCheckQueued) return;
    authenticationCheckQueued = true;
    queueMicrotask(() => {
      authenticationCheckQueued = false;
      if (active) notifyAuthenticationReady();
    });
  }
  const capture = event => {
    if (!event.isTrusted || !active) return;
    const source = event.composedPath()[0];
    if (source instanceof Element && source.getRootNode() !== document) { reject('WORKSPACE_RECORDING_UNSUPPORTED'); return; }
    const descriptor = target(event.target instanceof Element ? event.target : undefined);
    if (descriptor.error) { privateInteraction(descriptor.error, event); return; }
    notifyAuthenticationReady();
    const { element, kind } = descriptor;
    const anchor = element instanceof HTMLAnchorElement;
    if (anchor && (element.hasAttribute('download') || !['', '_self'].includes(element.target)
      || !['http:', 'https:'].includes(new URL(element.href).protocol))) {
      reject('WORKSPACE_RECORDING_UNSUPPORTED'); return;
    }
    if (event.type !== 'click') {
      if (event.isComposing || kind !== 'input' && event.type !== 'change') return;
      control(descriptor); return;
    }
    if (['input', 'check', 'select'].includes(kind) || gestures.suppressed) return;
    if (kind !== 'tap' || (event.button !== 0 || event.detail > 1
      || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey)) { reject('WORKSPACE_RECORDING_UNSUPPORTED'); return; }
    const action = sequence;
    emit({ type: 'tap', target: descriptor.target, locator: descriptor.locator });
    queueMicrotask(() => send({ kind: 'settled', action, navigates: anchor && !event.defaultPrevented }));
  };
  document.addEventListener('DOMContentLoaded', scheduleAuthenticationCheck, { once: true, signal: abort.signal });
  scheduleAuthenticationCheck();
  for (const type of ['click', 'input', 'change']) listen(type, capture);
  listen('keydown', event => {
    if (foreign() || !event.isTrusted || event.isComposing || event.key !== 'Enter') return;
    const descriptor = target(event.target instanceof Element ? event.target : undefined);
    if (descriptor.error) { privateInteraction(descriptor.error, event); return; }
    notifyAuthenticationReady();
    if (descriptor.kind === 'input') emit({ type: 'key', target: descriptor.target, locator: descriptor.locator, key: 'Enter' });
  });
}

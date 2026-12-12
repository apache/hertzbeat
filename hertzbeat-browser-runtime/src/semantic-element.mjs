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
/** Runs in the target document. Inspect control semantics before any caller reads its input value. */
export function describeSemanticElement(element) {
  const normalize = value => (value ?? '').replace(/\s+/g, ' ').trim();
  const privateName = /password|passwd|pwd|secret|token|api.?key|credential|user.?name|e.?mail|account|verification|captcha|one.?time|otp|authorization/i;
  const label = item => normalize(item.getAttribute('aria-label')
    || (item.getAttribute('aria-labelledby') ?? '').split(/\s+/).map(id => document.getElementById(id)?.textContent ?? '').join(' ')
    || [...(item.labels ?? [])].map(entry => entry.textContent).join(' '));
  const privateControl = item => item.matches('input,textarea,select,[contenteditable]') && privateName.test([
    item.type, item.name, item.id, item.autocomplete, item.getAttribute('aria-label'), item.getAttribute('placeholder'), label(item)
  ].filter(Boolean).join(' '));
  if (!(element instanceof HTMLElement) || element.getRootNode() !== document) return { error: 'WORKSPACE_RECORDING_UNSUPPORTED' };
  if (element instanceof HTMLLabelElement && element.control) element = element.control;
  const form = element.closest('form');
  if (privateControl(element) || form && [...form.querySelectorAll('input:not([type="hidden" i]),textarea,select,[contenteditable]')].some(privateControl)) {
    return { error: 'WORKSPACE_RECORDING_LOGIN_REQUIRED' };
  }
  const check = element.matches('input[type="checkbox" i],input[type="radio" i]');
  const select = element instanceof HTMLSelectElement;
  const inputButton = 'input[type="button" i]';
  const buttons = `button,[role="button"],${inputButton}`;
  const isButtonInput = element.matches(inputButton);
  const isInput = !check && !select && !isButtonInput && element.matches('input,textarea,[contenteditable]');
  // Only native action buttons use their visible caption as an accessible name.
  const actionName = item => item.matches(inputButton)
    ? label(item) || normalize(item.getAttribute('value'))
    : normalize(item.getAttribute('aria-label') || item.innerText);
  if (isButtonInput && element.disabled || (isInput || check || select) && (element.readOnly || element.disabled)
    || isInput && !element.isContentEditable && !element.matches('textarea,input:not([type]),input[type="text" i],input[type="search" i]')) {
    return { error: 'WORKSPACE_RECORDING_UNSUPPORTED' };
  }
  const id = element.getAttribute('data-testid');
  const testId = id && [...document.querySelectorAll('[data-testid]')].filter(item => item.getAttribute('data-testid') === id).length === 1;
  const name = isInput || check || select ? label(element) : actionName(element);
  let role;
  if (element.matches(buttons)) role = 'button';
  else if (element.matches('a[href]')) role = 'link';
  else if (check) role = element.type === 'radio' ? 'radio' : 'checkbox';
  else if (select) role = 'combobox';
  let locator;
  if ((isInput || check || select) && name && [...document.querySelectorAll('input,textarea,select,[contenteditable]')]
    .filter(item => label(item) === name).length === 1) {
    locator = { kind: 'label', name };
  } else if (role && name && [...document.querySelectorAll(`${buttons},a[href]`)].filter(item =>
    (item.matches(buttons) ? 'button' : 'link') === role && actionName(item) === name).length === 1) {
    locator = { kind: 'role', role, name };
  } else if (testId) locator = { kind: 'testId', name: id };
  if (!locator && element.id && document.querySelectorAll('#' + CSS.escape(element.id)).length === 1) {
    locator = { kind: 'id', name: element.id };
  }
  if (element === document.documentElement) locator = { kind: 'page', name: 'Page' };
  if (!locator || !locator.name || locator.name.length > 200 || /[\x00-\x1f]/.test(locator.name)) {
    return { error: 'WORKSPACE_RECORDING_UNSUPPORTED' };
  }
  let kind = 'tap';
  if (isInput) kind = 'input';
  else if (check) kind = 'check';
  else if (select) kind = 'select';
  else if (element === document.documentElement) kind = 'scroll';
  return { kind, target: locator.name, locator };
}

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
/** Classifies a private control without accessing its value or retaining its descriptors. */
export function semanticAuthenticationAction(element) {
  if (!(element instanceof HTMLElement)) return undefined;
  if (element instanceof HTMLLabelElement) element = element.control;
  if (!element?.matches('input,textarea,select,[contenteditable]')) return undefined;
  const descriptor = [element.type, element.name, element.id, element.autocomplete,
    element.getAttribute('aria-label'), element.getAttribute('placeholder')].filter(Boolean).join(' ');
  if (/verification|one.?time|otp|captcha/i.test(descriptor)) return 'verification';
  if (/password|passwd|pwd/i.test(descriptor)) return 'password';
  if (/user.?name|e.?mail|account/i.test(descriptor)) return 'username';
  return 'privateInput';
}

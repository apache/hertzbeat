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
/** Only a boolean leaves page evaluation; entered values never become diagnostics or model input. */
export async function assertLoginValuesAbsent(page, values) {
  if (!page || page.isClosed()) throw new Error('login_sensitive_content');
  const secrets = values.filter(value => typeof value === 'string' && value.length);
  for (const frame of page.frames()) {
    if (secrets.some(value => frame.url().includes(value) || frame.url().includes(encodeURIComponent(value))))
      throw new Error('login_sensitive_content');
    const exposed = await frame.evaluate(values => {
      const contains = text => values.some(value => String(text ?? '').includes(value));
      if (contains(document.documentElement?.textContent) || contains(document.title)) return true;
      const roots = [document];
      for (let index = 0; index < roots.length; index++) {
        for (const element of roots[index].querySelectorAll('*')) {
          if (element.shadowRoot) {
            roots.push(element.shadowRoot);
            if (contains(element.shadowRoot.textContent)) return true;
          }
          if ((element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) && contains(element.value)) return true;
          if ([...element.attributes].some(attribute => contains(attribute.value))) return true;
        }
      }
      return false;
    }, secrets);
    if (exposed) throw new Error('login_sensitive_content');
  }
}

export async function sanitizeLoginValues(page, values, handles) {
  for (const handle of handles) {
    await handle.evaluate(element => {
      if (element.isConnected && (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)) element.value = '';
    }).catch(() => {});
  }
  await assertLoginValuesAbsent(page, values);
}

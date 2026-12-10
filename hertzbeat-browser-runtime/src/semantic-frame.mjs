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
/** Same-origin embedding identity; equal frame URLs never select one frame by accident. */
export function describeSemanticFrames() {
  try {
    let view = window;
    const frames = [];
    while (view !== view.top) {
      const element = view.frameElement;
      if (!element || frames.length >= 3) throw new Error();
      const candidates = [...element.ownerDocument.querySelectorAll('iframe,frame')];
      let locator;
      for (const [kind, attribute] of [['testId', 'data-testid'], ['title', 'title'], ['id', 'id']]) {
        const name = element.getAttribute(attribute);
        if (name && name.length <= 200 && !/[\x00-\x1f]/.test(name)
          && candidates.filter(item => item.getAttribute(attribute) === name).length === 1) {
          locator = { kind, name }; break;
        }
      }
      if (!locator) throw new Error();
      frames.unshift(locator);
      view = view.parent;
    }
    return { frames };
  } catch { return { error: 'WORKSPACE_RECORDING_UNSUPPORTED' }; }
}

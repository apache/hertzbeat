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
/** Installed with the document recorder; deferred gestures are flushed before its stop marker. */
export function installSemanticGestures({ listen, describe, emit, reject }) {
  let lastWheel = -Infinity;
  let pointer;
  let drag;
  let suppressed = false;
  const pending = new Map();
  const scroll = element => {
    const target = describe(element ?? document.documentElement);
    if (target.error) { reject(target.error); return; }
    emit({ type: 'scroll', target: target.target, locator: target.locator,
      x: element?.scrollLeft ?? scrollX, y: element?.scrollTop ?? scrollY });
  };
  listen('wheel', event => { if (event.isTrusted) lastWheel = performance.now(); });
  listen('scroll', event => {
    const element = event.target instanceof Element ? event.target : null;
    if (element?.matches('input,textarea,[contenteditable]') || performance.now() - lastWheel > 500) return;
    const key = element ?? document;
    clearTimeout(pending.get(key)?.timer);
    pending.set(key, { element, timer: setTimeout(() => { pending.delete(key); scroll(element); }, 90) });
  });
  listen('pointerdown', event => {
    if (!event.isTrusted || event.button !== 0) return;
    suppressed = false;
    const target = describe(event.target);
    pointer = target.error ? undefined : { target, x: event.clientX, y: event.clientY };
  });
  listen('pointerup', event => {
    if (!event.isTrusted || !pointer) return;
    if (!drag && Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) > 8) {
      suppressed = true;
      emit({ type: 'drag', target: pointer.target.target, locator: pointer.target.locator,
        dx: event.clientX - pointer.x, dy: event.clientY - pointer.y });
    }
    pointer = undefined;
  });
  listen('dragstart', event => {
    if (!event.isTrusted) return;
    drag = describe(event.target);
    if (drag.error) reject(drag.error);
  });
  listen('drop', event => {
    if (!event.isTrusted || !drag || drag.error) return;
    const destination = describe(event.target);
    if (destination.error) { reject(destination.error); return; }
    suppressed = true;
    emit({ type: 'dragdrop', target: drag.target, locator: drag.locator, destination: destination.locator });
  });
  listen('dragend', () => { drag = undefined; pointer = undefined; });
  listen('dblclick', event => { if (event.isTrusted) reject('WORKSPACE_RECORDING_UNSUPPORTED'); });
  return {
    get suppressed() { return suppressed; },
    get settled() { return !pointer && !drag && pending.size === 0; },
    flush() {
      for (const { element, timer } of pending.values()) { clearTimeout(timer); scroll(element); }
      pending.clear();
    }
  };
}

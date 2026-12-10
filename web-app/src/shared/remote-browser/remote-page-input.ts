/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements.  See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License.  You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
import type { KeyboardEvent } from 'react';

export function remotePageKey<Key extends string>(event: KeyboardEvent, allowed: readonly Key[]): Key | undefined {
  if (event.nativeEvent.isComposing || event.keyCode === 229 || event.altKey) return;
  let key = event.key;
  if (event.ctrlKey || event.metaKey) {
    if (event.shiftKey || key.toLowerCase() !== 'a') return;
    key = 'ControlOrMeta+A';
  } else if (event.shiftKey) {
    if (key !== 'Tab') return;
    key = 'Shift+Tab';
  }
  return allowed.find(candidate => candidate === key);
}

export function remotePagePoint(
  element: Element,
  event: { clientX: number; clientY: number },
  frame: { width: number; height: number }
) {
  const box = element.getBoundingClientRect();
  if (!box.width || !box.height) return;
  const x = Math.floor(((event.clientX - box.left) * frame.width) / box.width);
  const y = Math.floor(((event.clientY - box.top) * frame.height) / box.height);
  if (x >= 0 && x < frame.width && y >= 0 && y < frame.height) return { x, y };
}

export function remoteWheelDelta(event: WheelEvent, height: number) {
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1;
  return Math.max(-1440, Math.min(1440, Math.round(event.deltaY * unit)));
}

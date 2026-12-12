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
import { publicCaptureUrl } from './capture-origin.mjs';

const privateName = /password|passwd|pwd|secret|token|api.?key|credential|user.?name|e.?mail|account|verification|one.?time|otp|authorization/i;
/** Decode URL punctuation only; malformed UTF-8 must not hide a parameterized URL. */
export function parameterizedUrl(value) {
  if (typeof value !== 'string') return false;
  let decoded = value;
  for (let depth = 0; depth <= 4; depth++) {
    if (/(?:https?:\/\/|\/\/|(?:^|[\s"'(])\/)[^\s"'<>]*[?#]/i.test(decoded.replace(/[\t\r\n]/g, ''))) return true;
    if (depth < 4) decoded = decoded.replace(/%([0-7][0-9a-f])/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  }
  return false;
}
const text = value => typeof value === 'string' && value.length > 0 && value.length <= 200
  && !/[\x00-\x1f]/.test(value) && !parameterizedUrl(value);
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).every(key => keys.includes(key));

export function semanticPath(value) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.length > 2048
    || /[\\\x00-\x20]/.test(value)) throw new Error('WORKSPACE_RECORDING_UNSUPPORTED');
  const url = new URL(value, 'https://semantic.invalid');
  if (url.href.slice(url.origin.length) !== value || parameterizedUrl(url.pathname)
    || /[?#]/.test(value) && !publicCaptureUrl(url.href, true)) throw new Error('WORKSPACE_RECORDING_UNSUPPORTED');
  return value;
}

export function semanticOrigin(value) {
  try {
    const url = new URL(value);
    if (typeof value !== 'string' || value.length > 2048 || !['http:', 'https:'].includes(url.protocol)
      || url.origin !== value || url.username || url.password) throw new Error();
    return value;
  } catch { throw new Error('WORKSPACE_RECORDING_UNSUPPORTED'); }
}

export function semanticLocator(value) {
  if (!exact(value, ['kind', 'name', 'role', 'frames']) || !text(value.name)
    || !['role', 'label', 'testId', 'id', 'page'].includes(value.kind)
    || value.kind === 'page' && value.name !== 'Page'
    || (value.kind === 'role' ? !['button', 'link', 'checkbox', 'radio', 'combobox'].includes(value.role) : value.role !== undefined)) {
    throw new Error('WORKSPACE_RECORDING_UNSUPPORTED');
  }
  const frames = value.frames;
  if (frames !== undefined && (!Array.isArray(frames) || !frames.length || frames.length > 3 || frames.some(frame =>
    !exact(frame, ['kind', 'name']) || !['testId', 'id', 'title'].includes(frame.kind) || !text(frame.name)))) {
    throw new Error('WORKSPACE_RECORDING_UNSUPPORTED');
  }
  return { kind: value.kind, name: value.name, ...(value.kind === 'role' ? { role: value.role } : {}),
    ...(frames ? { frames: frames.map(frame => ({ kind: frame.kind, name: frame.name })) } : {}) };
}

/** Finite semantic actions; arbitrary selectors, page code and credential input are not a wire contract. */
export function semanticStep(value) {
  if (!exact(value, ['type', 'target', 'value', 'locator', 'navigation', 'checked', 'x', 'y', 'dx', 'dy', 'destination', 'key', 'sourceOrigin', 'navigationOrigin'])) {
    throw new Error('WORKSPACE_RECORDING_UNSUPPORTED');
  }
  const origins = {};
  if (value.sourceOrigin !== undefined) origins.sourceOrigin = semanticOrigin(value.sourceOrigin);
  if (value.navigationOrigin !== undefined) {
    if (!origins.sourceOrigin || value.type !== 'navigate' && !(['tap', 'key'].includes(value.type) && value.navigation !== undefined)) {
      throw new Error('WORKSPACE_RECORDING_UNSUPPORTED');
    }
    origins.navigationOrigin = semanticOrigin(value.navigationOrigin);
  }
  if (value.type === 'navigate') {
    if (!exact(value, ['type', 'target', 'sourceOrigin', 'navigationOrigin'])) throw new Error('WORKSPACE_RECORDING_UNSUPPORTED');
    return { type: 'navigate', target: semanticPath(value.target), ...origins };
  }
  const fields = { tap: ['navigation'], input: ['value'], select: ['value'], check: ['checked'], scroll: ['x', 'y'],
    key: ['key', 'navigation'], drag: ['dx', 'dy'], dragdrop: ['destination'] }[value.type];
  if (!fields || !exact(value, ['type', 'target', 'locator', 'sourceOrigin', 'navigationOrigin', ...fields])) throw new Error('WORKSPACE_RECORDING_UNSUPPORTED');
  const locator = semanticLocator(value.locator);
  if (value.target !== locator.name) throw new Error('WORKSPACE_RECORDING_UNSUPPORTED');
  const result = { type: value.type, target: value.target, locator, ...origins };
  if (['input', 'select'].includes(value.type)) {
    if (privateName.test(locator.name)) throw new Error('WORKSPACE_RECORDING_LOGIN_REQUIRED');
    if (value.type === 'input' && locator.kind === 'role' || typeof value.value !== 'string' || value.value.length > 500
      || parameterizedUrl(value.value)) {
      throw new Error('WORKSPACE_RECORDING_UNSUPPORTED');
    }
    result.value = value.value;
  }
  if (value.type === 'check') {
    if (typeof value.checked !== 'boolean') throw new Error('WORKSPACE_RECORDING_UNSUPPORTED');
    result.checked = value.checked;
  }
  for (const field of fields.filter(field => ['x', 'y', 'dx', 'dy'].includes(field))) {
    const limit = value.type === 'scroll' ? 1_000_000 : 4096;
    if (!Number.isFinite(value[field]) || Math.abs(value[field]) > limit || value.type === 'scroll' && value[field] < 0) {
      throw new Error('WORKSPACE_RECORDING_UNSUPPORTED');
    }
    result[field] = value[field];
  }
  if (value.type === 'key') {
    if (value.key !== 'Enter') throw new Error('WORKSPACE_RECORDING_UNSUPPORTED');
    result.key = value.key;
  }
  if (value.type === 'dragdrop') result.destination = semanticLocator(value.destination);
  if (value.navigation !== undefined) result.navigation = semanticPath(value.navigation);
  return result;
}

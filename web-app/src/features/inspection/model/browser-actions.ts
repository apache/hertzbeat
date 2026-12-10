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
type SemanticFrameLocator = { kind: 'testId' | 'id' | 'title'; name: string };
export type SemanticLocator = {
  kind: 'role' | 'label' | 'testId' | 'id' | 'page';
  name: string;
  role?: 'button' | 'link' | 'checkbox' | 'radio' | 'combobox' | undefined;
  frames?: SemanticFrameLocator[] | undefined;
};
export const RECORDED_ACTION_TYPES = [
  'tap',
  'input',
  'select',
  'check',
  'scroll',
  'key',
  'drag',
  'dragdrop',
  'navigate'
] as const;
export type RecordedStep = { sourceOrigin?: string | undefined; navigationOrigin?: string | undefined } & (
  | { type: 'tap'; target: string; locator?: SemanticLocator | undefined; navigation?: string | undefined }
  | { type: 'input'; target: string; value: string; locator: SemanticLocator }
  | { type: 'select'; target: string; value: string; locator: SemanticLocator }
  | { type: 'check'; target: string; checked: boolean; locator: SemanticLocator }
  | { type: 'scroll'; target: string; x: number; y: number; locator: SemanticLocator }
  | { type: 'key'; target: string; key: 'Enter'; locator: SemanticLocator; navigation?: string | undefined }
  | { type: 'drag'; target: string; dx: number; dy: number; locator: SemanticLocator }
  | { type: 'dragdrop'; target: string; locator: SemanticLocator; destination: SemanticLocator }
  | { type: 'navigate'; target: string }
);
export type RecordingStepFieldProps = {
  step: RecordedStep;
  disabled: boolean;
  change: (value: RecordedStep) => void;
};
export type BrowserOperation = {
  sourceOrigin?: string | undefined;
  navigationOrigin?: string | undefined;
  kind: 'wait' | RecordedStep['type'];
  target: string;
  value?: string | undefined;
  locator?: SemanticLocator | undefined;
  navigation?: string | undefined;
  checked?: boolean | undefined;
  x?: number | undefined;
  y?: number | undefined;
  dx?: number | undefined;
  dy?: number | undefined;
  key?: 'Enter' | undefined;
  destination?: SemanticLocator | undefined;
};

export function changeBrowserOperationKind(
  operation: BrowserOperation,
  kind: BrowserOperation['kind']
): BrowserOperation {
  if (kind === operation.kind) return operation;
  const source = operation.sourceOrigin ? { sourceOrigin: operation.sourceOrigin } : {};
  if (kind === 'wait' || kind === 'navigate') return { kind, target: operation.target, ...source };
  if (kind === 'tap')
    return { kind, target: operation.target, ...source, ...(operation.locator ? { locator: operation.locator } : {}) };
  const locator: SemanticLocator =
    operation.locator ??
    (kind === 'scroll' ? { kind: 'page', name: 'Page' } : { kind: 'label', name: operation.target });
  if (kind === 'input' || kind === 'select')
    return {
      kind,
      ...source,
      target: locator.name,
      value: '',
      locator: kind === 'input' ? inputFieldLocator(locator) : locator
    };
  const defaults = {
    check: { checked: true },
    scroll: { x: 0, y: 0 },
    key: { key: 'Enter' as const },
    drag: { dx: 0, dy: 0 },
    dragdrop: { destination: locator }
  };
  return { kind, target: locator.name, locator, ...source, ...defaults[kind] };
}

function inputFieldLocator(locator: SemanticLocator): SemanticLocator {
  if (locator.kind !== 'role' && locator.kind !== 'page') return locator;
  return { kind: 'label', name: locator.name, ...(locator.frames ? { frames: locator.frames } : {}) };
}

export function ordinaryInputTarget(value: string) {
  return (
    Boolean(value.trim()) &&
    value.length <= 200 &&
    !/password|passwd|pwd|secret|token|api.?key|credential|user.?name|e.?mail|account|verification|one.?time|otp|authorization/i.test(
      value
    )
  );
}

/** Recorded labels and values must not become an alternate callback URL store. */
export function hasRecordedUrlParameters(value: string) {
  let decoded = value;
  for (let pass = 0; pass <= 4; pass++) {
    if (/(?:https?:\/\/|\/\/|(?:^|[\s"'(])\/)[^\s"'<>]*[?#]/i.test(decoded.replace(/[\t\r\n]/g, ''))) return true;
    decoded = decoded.replace(/%([0-7][0-9a-f])/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  }
  return false;
}

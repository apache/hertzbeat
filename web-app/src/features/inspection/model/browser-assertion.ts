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
export const assertionModes = ['assert', 'assertText', 'assertElement', 'assertRequest'] as const;
export type AssertionMode = (typeof assertionModes)[number];
export type ReviewAssertion = { type: AssertionMode; target: string; value?: string | undefined };

export const MAX_ASSERTION_TARGET_LENGTH = 500;
// eslint-disable-next-line no-control-regex -- Match the browser protocol's single-line target.
const invalidTargetCharacter = /[\u0000-\u001f\u007f\u2028\u2029]/u;

export function assertionMode(value: unknown) {
  return value === undefined ? 'assert' : assertionModes.find(mode => mode === value);
}

export function visualExtraction(data: Record<string, unknown>) {
  return assertionMode(data.assertionMode) === 'assert' &&
    typeof data.extractionPrompt === 'string' &&
    data.extractionPrompt.trim()
    ? data.extractionPrompt
    : undefined;
}

export function assertionTargetError(mode: AssertionMode, target: unknown) {
  if (typeof target !== 'string' || !target.trim() || target.length > MAX_ASSERTION_TARGET_LENGTH)
    return mode === 'assert' ? 'INVALID_VISUAL_ASSERTION' : 'INVALID_ASSERTION_TARGET';
  if (mode === 'assert') return;
  if (invalidTargetCharacter.test(target)) return 'INVALID_ASSERTION_TARGET';
  const trimmed = target.trim();
  if (mode === 'assertRequest' && (!trimmed.startsWith('/') || trimmed.startsWith('//') || /[\s?#\\]/u.test(trimmed)))
    return 'INVALID_ASSERTION_PATH';
}

export function validRequestStatus(value: unknown): value is string | undefined {
  return (
    value === undefined ||
    value === '' ||
    (typeof value === 'string' && value.length === 3 && /^[1-5][0-9]{2}$/.test(value))
  );
}

export function compileBrowserAssertion(data: Record<string, unknown>) {
  const type = assertionMode(data.assertionMode);
  if (!type) throw new Error('INVALID_ASSERTION_MODE');
  if (type === 'assert') return { type, target: typeof data.prompt === 'string' ? data.prompt : '' };
  const raw = typeof data[type] === 'string' ? data[type] : '';
  const error = assertionTargetError(type, raw);
  if (error) throw new Error(error);
  const target = raw.trim();
  if (type === 'assertRequest') {
    const value = data.assertRequestStatus;
    if (!validRequestStatus(value)) throw new Error('INVALID_ASSERTION_STATUS');
    if (value) return { type, target, value };
  }
  return { type, target };
}

export function reviewAssertionError({ type, target, value }: ReviewAssertion) {
  const targetError = assertionTargetError(type, target);
  if (targetError) return targetError;
  if (value !== undefined && (type !== 'assertRequest' || !value || !validRequestStatus(value)))
    return 'INVALID_ASSERTION_STATUS';
}

export function applyReviewAssertion(data: Record<string, unknown>, assertion: ReviewAssertion) {
  const error = reviewAssertionError(assertion);
  if (error) throw new Error(`inspection.execution.error.${error}`);
  const { type, target, value } = assertion;
  const fields: Record<string, unknown> = {
    ...data,
    assertionMode: type,
    [type === 'assert' ? 'prompt' : type]: target
  };
  if (type === 'assertRequest') {
    if (value) fields.assertRequestStatus = value;
    else delete fields.assertRequestStatus;
  }
  return fields;
}

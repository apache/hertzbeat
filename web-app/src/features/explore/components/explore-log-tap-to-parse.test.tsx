/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { TFunction } from 'i18next';
import { afterEach, expect, it, vi } from 'vitest';
import type { ValidateCalculatedFields } from '../model/explore-calculated-validation-contract';
import modules from '@/assets/i18n/explore/en-us.json';
import { ExploreLogCalculatedV2Editor } from './explore-log-calculated-v2-editor';

const t = ((key: string) => key) as TFunction;
const field = { id: 'builtin:body' as const, key: 'body', source: 'builtin' as const };
const sample = 'user=🧭Z first=42 target=42';
afterEach(cleanup);

it('opens the ordinary extraction form at the exact occurrence and validates the full source before apply', async () => {
  const validate = vi.fn<ValidateCalculatedFields>().mockResolvedValue({ valid: true, errors: [] }),
    onApply = vi.fn(),
    onClose = vi.fn();
  const start = sample.lastIndexOf('42');
  render(
    <ExploreLogCalculatedV2Editor
      raw={undefined}
      origin={{ field, sample, extractionSelection: { start, end: start + 2 } }}
      t={t}
      validate={validate}
      onApply={onApply}
      onClose={onClose}
    />
  );
  expect(screen.getByLabelText('explore.logCalculatedV2.sample')).toHaveValue(sample);
  expect(screen.getByLabelText<HTMLTextAreaElement>('explore.logCalculatedV2.pattern').value).toContain('(?<target>');
  expect(validate).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'explore.logCalculatedV2.preview' }));
  await waitFor(() => expect(validate).toHaveBeenCalledTimes(1));
  const [raw, preview] = validate.mock.calls[0]!;
  expect(preview).toEqual({ definitionId: 'c1', sourceText: sample });
  expect(JSON.parse(raw).fields[0]).toMatchObject({
    source: 'builtin:body',
    engine: 'regex',
    captures: [{ name: 'target' }]
  });
  await waitFor(() => expect(screen.getByRole('button', { name: 'common.confirm' })).toBeEnabled());
  fireEvent.click(screen.getByRole('button', { name: 'common.confirm' }));
  await waitFor(() => expect(onApply).toHaveBeenCalledWith(raw));
  expect(validate.mock.calls[1]?.[1]).toBeUndefined();
  expect(onClose).toHaveBeenCalledOnce();
});

it('preserves cancel and manual recovery when the supplied range cannot identify a capture', () => {
  const onApply = vi.fn(),
    onClose = vi.fn(),
    validate = vi.fn();
  render(
    <ExploreLogCalculatedV2Editor
      raw={undefined}
      origin={{ field, sample, extractionSelection: { start: -1, end: 2 } }}
      t={t}
      validate={validate}
      onApply={onApply}
      onClose={onClose}
    />
  );
  expect(screen.getByRole('alert')).toHaveTextContent('explore.logCalculatedV2.selectionUnavailable');
  const confirm = screen.getByRole('button', { name: 'common.confirm' });
  expect(confirm).toBeDisabled();
  fireEvent.change(screen.getByLabelText('explore.logCalculatedV2.pattern'), {
    target: { value: '(?<manual>[0-9]+)' }
  });
  expect(confirm).toBeEnabled();
  fireEvent.click(screen.getByRole('button', { name: 'common.cancel' }));
  expect(onClose).toHaveBeenCalledOnce();
  expect(onApply).not.toHaveBeenCalled();
  expect(validate).not.toHaveBeenCalled();
});

it('provides translated selection actions in every Explore locale', async () => {
  for (const locale of [
    modules,
    (await import('@/assets/i18n/explore/zh-cn.json')).default,
    (await import('@/assets/i18n/explore/zh-tw.json')).default,
    (await import('@/assets/i18n/explore/ja-jp.json')).default,
    (await import('@/assets/i18n/explore/pt-br.json')).default
  ]) {
    const text = locale.explore.logCalculatedV2;
    for (const value of [text.tapToParse, text.extractSelection, text.selectionHint, text.selectionUnavailable])
      expect(value.trim()).not.toBe('');
  }
});

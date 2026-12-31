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

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { i18n, initializeI18n, loadLocale } from '@/core/i18n/i18n';
import { DEFAULT_LOG_ANALYSIS } from '@/platform/perses';
import { draftFromQuery } from '../model/explore-submission-model';
import { ExploreLogsQueryForm } from './explore-logs-forms';

beforeAll(async () => {
  await initializeI18n();
  await loadLocale('en-US');
});
afterEach(cleanup);

const grouped = JSON.stringify({
  ...DEFAULT_LOG_ANALYSIS,
  representation: 'table',
  additionalMeasures: [{ function: 'avg', field: 'attribute:duration' }]
});

it.each([{ live: true }, { logRecordUid: 'record-1' }, {}, { logAnalysis: grouped }])(
  'submits once when a complete log search blurs into its Query button in %o',
  context => {
    const query = {
      signal: 'logs' as const,
      timeRange: 'last-30m' as const,
      searchSyntax: 'structured-v1' as const,
      query: 'service:old',
      ...context
    };
    const submit = vi.fn((event: React.FormEvent) => event.preventDefault());
    const props = {
      query,
      submission: {
        draft: { ...draftFromQuery(query), query: 'service:new' },
        errors: {},
        updateField: vi.fn(),
        resetDraft: vi.fn()
      },
      t: i18n.t,
      submit,
      refresh: vi.fn(),
      history: { entries: [] },
      restore: vi.fn(),
      editor: { valid: true, reset: vi.fn() }
    } as unknown as ComponentProps<typeof ExploreLogsQueryForm>;
    render(<ExploreLogsQueryForm {...props} />, { wrapper: MemoryRouter });
    const form = screen.getByRole('form', { name: i18n.t('explore.queryToolbar') });
    const search = within(form).getByRole('combobox', { name: i18n.t('explore.queryLabels.logs') });
    const run = screen.getByRole('button', { name: i18n.t('common.query') });
    expect(form).toContainElement(run);
    expect(run).toHaveAttribute('type', 'submit');
    search.focus();
    fireEvent.blur(search, { relatedTarget: run });
    expect(submit).not.toHaveBeenCalled();
    fireEvent.click(run);
    expect(submit).toHaveBeenCalledOnce();
  }
);

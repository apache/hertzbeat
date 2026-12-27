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
import { I18nextProvider } from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, expect, it } from 'vitest';
import { i18n, loadLocale } from '@/core/i18n/i18n';
import messages from '@/assets/i18n/explore/en-us.json';
import { MetricExemplarDisclosure } from './metric-exemplar-disclosure';
import { MetricExemplarTable } from './metric-exemplar-table';

afterEach(cleanup);

beforeAll(async () => {
  await i18n.init({ lng: 'en-US', interpolation: { escapeValue: false }, resources: {} });
  await loadLocale('en-US');
});

it('publishes the translated table and preserves a measured value without trace context', () => {
  const sample = {
    sampleTimeUnixNano: '1000123456',
    timeUnixNano: '1000000000',
    value: '9007199254740993',
    unit: 'By',
    traceId: null,
    spanId: null,
    labels: {}
  };
  render(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter>
        <MetricExemplarTable rows={[sample]} timeZone="UTC" truncated={false} tracePath={() => undefined} />
      </MemoryRouter>
    </I18nextProvider>
  );
  const locale = messages.explore.metricExemplars;
  expect(screen.getByRole('table', { name: locale.title })).toHaveTextContent('9007199254740993 By');
  expect(screen.getByText(locale.missing)).toBeVisible();
  expect(screen.getByTitle('1970-01-01T00:00:01.000123456Z')).toBeVisible();
  expect(screen.queryByRole('link')).toBeNull();
});

it('mounts the evidence only while its native disclosure is open', async () => {
  render(
    <I18nextProvider i18n={i18n}>
      <MetricExemplarDisclosure>
        <p>Recorded samples</p>
      </MetricExemplarDisclosure>
    </I18nextProvider>
  );
  const summary = screen.getByText(messages.explore.metricExemplars.title, { selector: 'summary' });
  expect(screen.queryByText('Recorded samples')).toBeNull();
  fireEvent.click(summary);
  expect(await screen.findByText('Recorded samples')).toBeVisible();
  fireEvent.click(summary);
  await waitFor(() => expect(screen.queryByText('Recorded samples')).toBeNull());
});

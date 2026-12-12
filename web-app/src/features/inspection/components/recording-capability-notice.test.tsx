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
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConfigProvider } from 'antd';
import en from '@/assets/i18n/en-us.json';
import ja from '@/assets/i18n/ja-jp.json';
import pt from '@/assets/i18n/pt-br.json';
import zhCn from '@/assets/i18n/zh-cn.json';
import zhTw from '@/assets/i18n/zh-tw.json';
import { DirectRecordingDialog } from './direct-recording-dialog';
import { RecordingCapabilityNotice } from './recording-capability-notice';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => (en as Record<string, unknown>)[key] ?? key })
}));
vi.mock('@/features/browser-domain-policy', () => ({ DirectRecordingRules: () => null }));
afterEach(cleanup);

it('shows an actionable limitation without dispatching or hiding it behind a tooltip', () => {
  render(<RecordingCapabilityNotice />);
  expect(screen.getByRole('alert')).toHaveTextContent(en['inspection.recorder.capability.title']);
  expect(screen.getByRole('alert')).toHaveTextContent(en['inspection.recorder.capability.description']);
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

it('warns before starting a direct browser and retains the notice after close and reopen', async () => {
  const state = {
    open: true,
    show: vi.fn(),
    close: vi.fn(),
    pending: false,
    error: '',
    url: '',
    target: '',
    setTarget: vi.fn(),
    collector: '',
    setCollector: vi.fn(),
    executors: { data: [], isError: false, isFetching: false },
    refreshExecutors: vi.fn().mockResolvedValue(undefined),
    retained: false,
    invalid: false,
    start: vi.fn().mockResolvedValue(undefined)
  };
  const dialog = (open: boolean) => (
    <ConfigProvider theme={{ token: { motion: false } }}>
      <DirectRecordingDialog state={{ ...state, open }} onReopen={vi.fn()} />
    </ConfigProvider>
  );
  const view = render(dialog(true));
  await waitFor(() => expect(screen.getByText(en['inspection.recorder.capability.title'])).toBeVisible());
  view.rerender(dialog(false));
  view.rerender(dialog(true));
  await waitFor(() => expect(screen.getByText(en['inspection.recorder.capability.description'])).toBeVisible());
  expect(state.start).not.toHaveBeenCalled();
});

it('provides current capability and capture explanations in every supported locale', () => {
  for (const catalog of [en, ja, pt, zhCn, zhTw]) {
    for (const key of [
      'inspection.recorder.capability.title',
      'inspection.recorder.capability.description',
      'inspection.recorder.capability.details',
      'inspection.recorder.capability.authorizedSummary',
      'inspection.recorder.capture.privacy'
    ] as const) {
      expect(catalog[key].trim().length).toBeGreaterThan(5);
      expect(catalog[key]).not.toMatch(/inspection\./);
    }
  }
  const details = en['inspection.recorder.capability.details'].toLowerCase();
  for (const phrase of [
    'default protected mode',
    'drafts',
    'after review',
    'initial-origin',
    'clicks',
    'inputs',
    'checks',
    'main-frame coordinate drags',
    'tagged keys',
    'semantic drag-and-drop',
    'framed drags remain unsupported'
  ])
    expect(details).toContain(phrase);
  expect(en['inspection.recorder.capture.privacy']).toContain('cannot be automatically replayed');
  expect(en.inspection.browser.recording.hint).not.toContain('ordinary clicks');
});

it('keeps the top notice short while preserving limitations for recording help', () => {
  expect(en['inspection.recorder.capability.description']).toContain('Sign-in inputs are not saved');
  expect(en['inspection.recorder.capability.description']).not.toContain('framed drags');
  render(<RecordingCapabilityNotice profile="authorized-site-v1" />);
  expect(screen.getByRole('alert')).toHaveTextContent(en['inspection.recorder.capability.authorizedSummary']);
  expect(screen.getByRole('alert')).not.toHaveTextContent(en.inspection.replayProfile.risk);
});

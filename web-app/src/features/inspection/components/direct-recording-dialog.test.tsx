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
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ConfigProvider } from 'antd';
import { DirectRecordingDialog } from './direct-recording-dialog';
import type { DirectRecordingView } from '../model/direct-recording';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      typeof options?.code === 'string' ? `${key}: ${options.code}` : key
  })
}));
vi.mock('@/features/browser-domain-policy', () => ({ DirectRecordingRules: () => null }));
afterEach(cleanup);
it('opens an interactive Ant Tour on the practice launch and resumes it without starting a recording', async () => {
  const value = { ...state(), practice: true, target: 'http://practice.hertzbeat.invalid/en-us/' };
  const view = render(dialog(value));
  const tour = () => document.querySelector('.ant-tour [data-practice-tour]');
  expect(tour()).toBeNull();
  value.executors.data = [{ collectorIdentity: 'main', ready: true }];
  view.rerender(dialog(value));
  const start = screen.getByRole('button', { name: 'inspection.practice.start' });
  await waitFor(() => expect(tour()).toHaveAttribute('data-practice-tour', 'start'));
  expect(start).toHaveAttribute('data-practice-tour-active', 'start');
  expect(tour()?.closest('[role="dialog"]')).toContainElement(start);
  expect(document.querySelector('.ant-tour-mask svg, .ant-tour-next-btn')).toBeNull();
  fireEvent.keyDown(start, { key: 'Escape' });
  expect(tour()).toBeNull();
  expect(value.close).not.toHaveBeenCalled();
  view.unmount();
  render(dialog(value));
  expect(tour()).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.tips.reopen' }));
  expect(tour()).toHaveAttribute('data-practice-tour', 'start');
  expect(value.start).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.practice.start' }));
  expect(value.start).toHaveBeenCalledOnce();
});
it('introduces the practice task and starts only on click after a verified executor', () => {
  const value = state();
  value.practice = true;
  value.executors.data = [{ collectorIdentity: 'main', ready: true }];
  value.target = 'http://practice.hertzbeat.invalid/zh-cn/';
  const { rerender } = render(dialog(value));
  expect(screen.getByText('inspection.practice.intro')).toBeInTheDocument();
  expect(screen.queryByDisplayValue(value.target)).toBeNull();
  expect(screen.queryByRole('combobox')).toBeNull();
  const start = () => screen.getByRole('button', { name: 'inspection.practice.start' });
  expect(start()).toBeEnabled();
  expect(document.querySelector('[data-recording-tip]')).toBeNull();
  rerender(dialog({ ...value, executors: { isFetching: true, isError: false } }));
  expect(start()).toBeDisabled();
  expect(value.start).not.toHaveBeenCalled();
  rerender(dialog(value));
  fireEvent.click(start());
  expect(value.start).toHaveBeenCalledOnce();
});
const savedRecordingPath = '/inspections/recordings/11111111-1111-4111-8111-111111111111';

function state(): DirectRecordingView {
  return {
    open: true,
    show: vi.fn(),
    close: vi.fn(),
    pending: false,
    error: '',
    url: '',
    target: 'https://example.test/',
    setTarget: vi.fn(),
    collector: 'main',
    setCollector: vi.fn(),
    executors: {
      data: [{ collectorIdentity: 'main', ready: false, reasonCode: 'BROWSER_EGRESS_UNVERIFIED' }],
      isError: false,
      isFetching: false
    },
    refreshExecutors: vi.fn().mockResolvedValue(undefined),
    retained: false,
    invalid: false,
    start: vi.fn().mockResolvedValue(undefined)
  };
}
function dialog(value: DirectRecordingView, onReopen = vi.fn()) {
  return (
    <ConfigProvider theme={{ token: { motion: false } }}>
      <DirectRecordingDialog state={value} onReopen={onReopen} />
    </ConfigProvider>
  );
}
it('anchors the first tip to the target URL, remembers skipping and waits for an explicit start', () => {
  const value = state();
  value.executors.data = [{ collectorIdentity: 'main', ready: true }];
  value.target = '';
  const view = render(dialog(value));
  const tip = () => document.querySelector<HTMLElement>('[data-recording-tip]');
  expect(tip()).toHaveAttribute('data-recording-tip', 'target');
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.tips.skip' }));
  view.unmount();
  const next = render(dialog({ ...value, target: 'https://example.test/' }));
  expect(tip()).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'inspection.recorder.tips.reopen' }));
  expect(tip()).toHaveAttribute('data-recording-tip', 'start');
  expect(screen.getByRole('button', { name: 'inspection.recorder.direct.start' }).parentElement).toContainElement(
    tip()
  );
  next.rerender(dialog({ ...value, pending: true }));
  expect(tip()).toBeNull();
  expect(value.start).not.toHaveBeenCalled();
});
it('guides the editable URL during executor lookup and waits for confirmed readiness before suggesting Start', () => {
  const value = state();
  value.target = '';
  value.executors = { isFetching: true, isError: false };
  const { rerender } = render(dialog(value));
  const tip = () => document.querySelector('[data-recording-tip]');
  const target = screen.getByRole('textbox', { name: 'inspection.recorder.direct.target' });
  const start = screen.getByRole('button', { name: 'inspection.recorder.direct.start' });
  expect(target).toBeEnabled();
  expect(tip()).toHaveAttribute('data-recording-tip', 'target');
  expect(target.nextElementSibling).toBe(tip());
  expect(start).toBeDisabled();

  rerender(dialog({ ...value, retained: true }));
  expect(tip()).toBeNull();
  rerender(dialog({ ...value, executors: { isFetching: false, isError: true } }));
  expect(tip()).toBeNull();
  rerender(dialog({ ...value, executors: { isFetching: false, isError: false, data: [] } }));
  expect(tip()).toBeNull();
  value.target = 'https://example.test/';
  rerender(dialog(value));
  expect(tip()).toBeNull();
  expect(start).toBeDisabled();
  rerender(
    dialog({
      ...value,
      executors: { isFetching: false, isError: false, data: [{ collectorIdentity: 'main', ready: true }] }
    })
  );
  expect(start).toBeEnabled();
  expect(tip()).toHaveAttribute('data-recording-tip', 'start');
  expect(value.start).not.toHaveBeenCalled();
});
it('shows the confirmed error and reopens the saved recording in place without starting another', () => {
  const value = state();
  value.executors.data = [{ collectorIdentity: 'main', ready: true }];
  value.error = 'inspection.authorization.unresolved';
  value.url = savedRecordingPath;
  const onReopen = vi.fn();
  const openWindow = vi.spyOn(window, 'open').mockReturnValue(null);
  render(dialog(value, onReopen));
  const modal = within(screen.getByRole('dialog', { name: 'inspection.recorder.direct.title' }));
  expect(modal.getByText(value.error).closest('[role="alert"]')).toBeInTheDocument();
  expect(modal.queryByRole('link', { name: 'inspection.recorder.reopenTab' })).not.toBeInTheDocument();
  fireEvent.click(modal.getByRole('button', { name: 'inspection.recorder.reopenTab' }));
  expect(onReopen).toHaveBeenCalledExactlyOnceWith(value.url);
  expect(openWindow).not.toHaveBeenCalled();
  expect(modal.queryByText('inspection.recorder.direct.pendingHint')).not.toBeInTheDocument();
  expect(value.start).not.toHaveBeenCalled();
});

it('announces preparation immediately, blocks repeat actions and restores the retained retry', async () => {
  const value = state();
  value.executors.data = [{ collectorIdentity: 'main', ready: true }];
  const onReopen = vi.fn();
  const { rerender } = render(dialog(value, onReopen));
  const modal = within(screen.getByRole('dialog'));
  const start = modal.getByRole('button', { name: 'inspection.recorder.direct.start' });
  await waitFor(() => expect(start).toBeVisible());
  expect(modal.queryByRole('button', { name: 'inspection.recorder.reopenTab' })).not.toBeInTheDocument();
  fireEvent.click(start);
  expect(value.start).toHaveBeenCalledOnce();

  const retained = { ...value, retained: true, url: savedRecordingPath };
  rerender(dialog({ ...retained, pending: true }, onReopen));
  const status = modal.getByRole('status');
  expect(status).toHaveTextContent('inspection.recorder.preparingTab');
  expect(status).toBeVisible();
  expect(status.querySelector('[aria-hidden="true"]')).toBeVisible();
  expect(start).toBeDisabled();
  const reopen = modal.getByRole('button', { name: 'inspection.recorder.reopenTab' });
  expect(reopen).toBeDisabled();
  fireEvent.click(reopen);
  fireEvent.click(start);
  fireEvent.keyDown(modal.getByRole('textbox'), { key: 'Enter', code: 'Enter' });
  expect(onReopen).not.toHaveBeenCalled();
  expect(value.start).toHaveBeenCalledOnce();

  rerender(dialog(retained, onReopen));
  expect(modal.queryByText('inspection.recorder.preparingTab')).not.toBeInTheDocument();
  expect(modal.getByText('inspection.recorder.direct.pendingHint')).toBeVisible();
  fireEvent.click(modal.getByRole('button', { name: 'inspection.recorder.direct.retry' }));
  expect(value.start).toHaveBeenCalledTimes(2);
});

it('shows a bounded localized probe reason and offers retry without permitting start', () => {
  const value = state();
  render(dialog(value));
  const reason = screen.getByText(/inspection.recorder.direct.egressUnverified: BROWSER_EGRESS_UNVERIFIED/);
  expect(reason).toHaveAttribute('role', 'status');
  expect(screen.getByRole('button', { name: 'inspection.recorder.direct.start' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: /inspection.recorder.direct.refreshExecutors/ }));
  expect(value.refreshExecutors).toHaveBeenCalledOnce();
  expect(value.start).not.toHaveBeenCalled();
});
it('hides stale evidence and blocks retry, start and Enter while a new probe is running', () => {
  const value = state();
  value.executors.isFetching = true;
  value.executors.data![0]!.ready = true;
  render(dialog(value));
  expect(screen.queryByText(/BROWSER_EGRESS_UNVERIFIED/)).not.toBeInTheDocument();
  expect(screen.getByText('inspection.recorder.direct.checkingExecutors')).toHaveAttribute('role', 'status');
  expect(screen.getByRole('button', { name: /inspection.recorder.direct.refreshExecutors/ })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'inspection.recorder.direct.start' })).toBeDisabled();
  fireEvent.keyDown(screen.getByRole('textbox', { name: 'inspection.recorder.direct.target' }), {
    key: 'Enter',
    code: 'Enter'
  });
  expect(value.start).not.toHaveBeenCalled();
});
it('does not expose unknown raw error strings and keeps retry after close/reopen', () => {
  const value = state();
  value.executors.data![0]!.reasonCode = 'private unexpected payload';
  const view = render(dialog(value));
  expect(screen.queryByText(/private unexpected payload/)).not.toBeInTheDocument();
  expect(screen.getByText(/inspection.recorder.direct.probeUnavailable/)).toHaveAttribute('role', 'status');
  view.rerender(dialog({ ...value, open: false }));
  view.rerender(dialog(value));
  expect(screen.getByRole('button', { name: /inspection.recorder.direct.refreshExecutors/ })).toBeEnabled();
});
it('does not use cached ready evidence after a failed probe', () => {
  const value = state();
  value.executors.isError = true;
  value.executors.data![0]!.ready = true;
  render(dialog(value));
  expect(screen.getByRole('button', { name: 'inspection.recorder.direct.start' })).toBeDisabled();
});

it('uses the same start decision for Enter in the URL field and the dialog action', () => {
  const value = state();
  value.executors.data![0]!.ready = true;
  const { rerender } = render(dialog(value));
  const input = screen.getByRole('textbox', { name: 'inspection.recorder.direct.target' });
  const enter = () => {
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
    fireEvent.keyUp(input, { key: 'Enter', code: 'Enter' });
  };
  expect(screen.getByRole('button', { name: 'inspection.recorder.direct.start' })).toBeEnabled();
  enter();
  expect(value.start).toHaveBeenCalledOnce();
  rerender(dialog({ ...value, invalid: true }));
  expect(screen.getByRole('button', { name: 'inspection.recorder.direct.start' })).toBeDisabled();
  enter();
  expect(value.start).toHaveBeenCalledOnce();
});

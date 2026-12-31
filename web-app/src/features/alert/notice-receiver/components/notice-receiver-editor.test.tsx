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

import { ConfigProvider } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createNoticeReceiverDraft,
  noticeReceiverDraftFromDetail,
  type NoticeReceiverDraft
} from '../model/notice-receiver-model';
import { NoticeReceiverEditor } from './notice-receiver-editor';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

describe('NoticeReceiverEditor', () => {
  afterEach(cleanup);
  it('shows configured-secret retain and explicit clear controls without echoing the value', () => {
    const update = vi.fn();
    const setSecretCleared = vi.fn();
    const draft = {
      ...createNoticeReceiverDraft(),
      id: 8,
      name: 'Slack',
      type: 8 as const,
      configuredSecrets: ['slackWebHookUrl' as const]
    };
    render(
      <NoticeReceiverEditor
        draft={draft}
        saving={false}
        testing={false}
        update={update}
        busy={false}
        canTest
        selectType={vi.fn()}
        setSecretCleared={setSecretCleared}
        close={vi.fn()}
        submit={vi.fn()}
        test={vi.fn()}
      />
    );

    const secret = screen.getByPlaceholderText('noticeReceivers.secret.retainHint');
    expect(secret).toHaveValue('');
    expect(screen.queryByDisplayValue(/https?:\/\//)).not.toBeInTheDocument();
    fireEvent.change(secret, { target: { value: 'replacement' } });
    expect(update).toHaveBeenCalledWith({ slackWebHookUrl: 'replacement' });
    fireEvent.click(screen.getByText('noticeReceivers.secret.clearSaved'));
    expect(setSecretCleared).toHaveBeenCalledWith('slackWebHookUrl', true);
  });

  it('asks for the saved credential again as soon as its destination changes', () => {
    const saved = noticeReceiverDraftFromDetail({
      id: 15,
      name: 'Ntfy',
      type: 15,
      typeKey: 'ntfy',
      options: { ntfyTopic: 'alerts' },
      configuredSecrets: ['ntfyToken']
    });
    const editor = (draft: NoticeReceiverDraft) => (
      <NoticeReceiverEditor
        draft={draft}
        saving={false}
        testing={false}
        busy={false}
        canTest
        update={vi.fn()}
        selectType={vi.fn()}
        setSecretCleared={vi.fn()}
        close={vi.fn()}
        submit={vi.fn()}
        test={vi.fn()}
      />
    );
    const { rerender } = render(editor(saved));
    expect(screen.queryByText('noticeReceivers.secret.reenter')).not.toBeInTheDocument();

    rerender(editor({ ...saved, ntfyTopic: 'other' }));

    expect(screen.getByText('noticeReceivers.secret.destinationChanged')).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('noticeReceivers.secret.retainHint')).not.toBeInTheDocument();
    expect(screen.getByText('noticeReceivers.secret.clearSaved')).toBeInTheDocument();
  });

  it('allows explicitly clearing a stored token after switching off WebHook authentication', async () => {
    const setSecretCleared = vi.fn();
    const draft = {
      ...createNoticeReceiverDraft(),
      id: 5,
      name: 'Gateway',
      type: 2 as const,
      originalOptions: { hookAuthType: 'Bearer' as const },
      configuredSecrets: ['hookAuthToken' as const, 'hookUrl' as const]
    };
    render(
      <ConfigProvider theme={{ token: { motion: false } }}>
        <NoticeReceiverEditor
          draft={draft}
          saving={false}
          testing={false}
          update={vi.fn()}
          busy={false}
          canTest
          selectType={vi.fn()}
          setSecretCleared={setSecretCleared}
          close={vi.fn()}
          submit={vi.fn()}
          test={vi.fn()}
        />
      </ConfigProvider>
    );
    await waitFor(() => expect(screen.getByText('noticeReceivers.secret.confirmDisable')).toBeVisible());
    const controls = screen.getAllByText('noticeReceivers.secret.clearSaved');
    expect(controls).toHaveLength(2);
    fireEvent.click(controls[1]!);
    expect(setSecretCleared).toHaveBeenCalledWith('hookAuthToken', true);
  });
  it('requests the replacement token on a changed chat without showing a misleading retain hint', async () => {
    const draft = {
      ...createNoticeReceiverDraft(),
      id: 8,
      name: 'On call',
      type: 7 as const,
      originalOptions: { tgUserId: 'room-a' },
      tgUserId: 'room-b',
      configuredSecrets: ['tgBotToken' as const]
    };
    render(
      <ConfigProvider theme={{ token: { motion: false } }}>
        <NoticeReceiverEditor
          draft={draft}
          saving={false}
          testing={false}
          update={vi.fn()}
          busy={false}
          canTest
          selectType={vi.fn()}
          setSecretCleared={vi.fn()}
          close={vi.fn()}
          submit={vi.fn()}
          test={vi.fn()}
        />
      </ConfigProvider>
    );
    await waitFor(() => expect(screen.getByText('noticeReceivers.secret.destinationChanged')).toBeVisible());
    expect(screen.queryByPlaceholderText('noticeReceivers.secret.retainHint')).toBeNull();
  });
  it('disables every draft mutation and close affordance while busy', () => {
    const draft = { ...createNoticeReceiverDraft(), name: 'Email', email: 'ops@example.test' };
    render(
      <NoticeReceiverEditor
        draft={draft}
        saving
        testing={false}
        busy
        canTest
        update={vi.fn()}
        selectType={vi.fn()}
        setSecretCleared={vi.fn()}
        close={vi.fn()}
        submit={vi.fn()}
        test={vi.fn()}
      />
    );

    expect(screen.getByDisplayValue('Email')).toBeDisabled();
    expect(screen.getByRole('combobox')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'noticeReceivers.test' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'common.cancel' })).toBeDisabled();
    expect(screen.getByText('common.confirm').closest('button')).toBeDisabled();
  });

  it('publishes the backend name limit on the name control', () => {
    render(
      <NoticeReceiverEditor
        draft={{
          ...createNoticeReceiverDraft(),
          name: 'WeCom',
          type: 10,
          corpId: 'corp',
          agentId: 1,
          appSecret: 'secret',
          userId: 'ops'
        }}
        saving={false}
        testing={false}
        busy={false}
        canTest
        update={vi.fn()}
        selectType={vi.fn()}
        setSecretCleared={vi.fn()}
        close={vi.fn()}
        submit={vi.fn()}
        test={vi.fn()}
      />
    );

    expect(screen.getByDisplayValue('WeCom')).toHaveAttribute('maxlength', '100');
  });

  it('uses the source modal geometry and field-local validation before write', () => {
    const submit = vi.fn();
    render(
      <NoticeReceiverEditor
        draft={createNoticeReceiverDraft()}
        saving={false}
        testing={false}
        busy={false}
        canTest
        update={vi.fn()}
        selectType={vi.fn()}
        setSecretCleared={vi.fn()}
        close={vi.fn()}
        submit={submit}
        test={vi.fn()}
      />
    );

    expect(document.querySelector('.ant-modal')).toHaveStyle({ width: '40%' });
    fireEvent.click(screen.getByRole('button', { name: 'common.confirm' }));

    expect(submit).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox', { name: 'noticeReceivers.nameField' })).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('textbox', { name: 'noticeReceivers.fields.email' })).toHaveAttribute(
      'aria-invalid',
      'true'
    );
    expect(screen.getByText('noticeReceivers.required')).toBeInTheDocument();
    expect(screen.getByText('noticeReceivers.emailInvalid')).toBeInTheDocument();
  });

  it('hides normal and retained test controls when test admission is unavailable', () => {
    const draft = { ...createNoticeReceiverDraft(), name: 'Email', email: 'ops@example.test' };
    const base = {
      draft,
      saving: false,
      testing: false,
      busy: false,
      canTest: false,
      update: vi.fn(),
      selectType: vi.fn(),
      setSecretCleared: vi.fn(),
      close: vi.fn(),
      submit: vi.fn()
    };
    const view = render(<NoticeReceiverEditor {...base} test={vi.fn()} />);

    expect(screen.queryByRole('button', { name: 'noticeReceivers.test' })).not.toBeInTheDocument();
    expect(screen.getByText('common.confirm').closest('button')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'common.cancel' })).toBeInTheDocument();

    view.rerender(
      <NoticeReceiverEditor
        {...base}
        busy
        testRecovery={{ phase: 'delivery-uncertain', failure: 'unavailable' }}
        retryTest={vi.fn()}
        dismissTestRecovery={vi.fn()}
      />
    );
    expect(screen.queryByRole('button', { name: 'common.retry' })).not.toBeInTheDocument();
  });

  it('requires an explicit retry or cancel after test delivery becomes uncertain', () => {
    const retryTest = vi.fn();
    const dismissTestRecovery = vi.fn();
    render(
      <NoticeReceiverEditor
        draft={{ ...createNoticeReceiverDraft(), name: 'Email', email: 'ops@example.test' }}
        saving={false}
        testing={false}
        busy
        canTest
        testRecovery={{ phase: 'delivery-uncertain', failure: 'unavailable' }}
        update={vi.fn()}
        selectType={vi.fn()}
        setSecretCleared={vi.fn()}
        close={vi.fn()}
        submit={vi.fn()}
        retryTest={retryTest}
        dismissTestRecovery={dismissTestRecovery}
      />
    );

    expect(screen.getByText('noticeReceivers.testError.unavailable')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'common.retry' }));
    expect(retryTest).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'common.cancel' }));
    expect(dismissTestRecovery).toHaveBeenCalledTimes(1);
  });

  it('does not allow cancellation or another retry while an explicit retry is in flight', () => {
    render(
      <NoticeReceiverEditor
        draft={{ ...createNoticeReceiverDraft(), name: 'Email', email: 'ops@example.test' }}
        saving={false}
        testing
        busy
        canTest
        testRecovery={{ phase: 'delivery-uncertain', failure: 'error' }}
        update={vi.fn()}
        selectType={vi.fn()}
        setSecretCleared={vi.fn()}
        close={vi.fn()}
        submit={vi.fn()}
        retryTest={vi.fn()}
        dismissTestRecovery={vi.fn()}
      />
    );

    expect(screen.getByRole('button', { name: /common.retry/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'common.cancel' })).toBeDisabled();
  });
});

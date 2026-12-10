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
import { Button, Form, Select } from 'antd';
import { useTranslation } from 'react-i18next';
import type { SupportedLocale } from '@/core/i18n/locale';
import type { RecordingWorkspaceView } from '../model/recording-workspace';
import { practiceOrigin } from '../model/inspection-practice';
import { usePracticeAccount, type PracticeAccountFields } from '../controller/use-practice-account';
import { PracticeAccountTour, PracticeSampleFields } from '../components/practice-sample-fields';
import { sampleLogin } from '../controller/practice-account';
import styles from '../components/practice-recording-guide.module.css';

export function PracticeAccount({
  state,
  locale,
  enabled
}: {
  state: RecordingWorkspaceView;
  locale: SupportedLocale;
  enabled: boolean;
}) {
  const { t } = useTranslation();
  const account = usePracticeAccount(state, locale, enabled);
  const { catalog } = account;
  if (catalog.isPending) return <p role="status">{t('common.loading')}</p>;
  if (catalog.isError)
    return (
      <div role="alert">
        {t('credentials.errors.REQUEST_FAILED')}{' '}
        <Button onClick={() => void catalog.refetch()}>{t('common.retry')}</Button>
      </div>
    );
  if (!catalog.data.encryptionReady)
    return <p role="alert">{t('credentials.errors.CREDENTIAL_ENCRYPTION_UNAVAILABLE')}</p>;
  return <AccountForm account={account} enabled={enabled} />;
}

type Account = ReturnType<typeof usePracticeAccount>;
function AccountForm({ account, enabled }: { account: Account; enabled: boolean }) {
  const { t } = useTranslation();
  const { partial, creating, options, selected, choose, busy, submit } = account;
  const disabled = !enabled || busy;
  const action = (
    <Button
      data-practice-action="save-account"
      aria-label={t('inspection.practice.saveUse')}
      aria-busy={busy}
      type="primary"
      htmlType="submit"
      disabled={disabled || (!creating && !partial && !selected)}
      loading={busy}
    >
      {t('inspection.practice.saveUse')}
    </Button>
  );
  return (
    <Form<PracticeAccountFields>
      className={styles.practiceForm}
      layout="vertical"
      size="small"
      disabled={disabled}
      initialValues={{ name: t('inspection.practice.operator') }}
      onFinish={fields => void submit(fields)}
    >
      <AccountSelection account={account} />
      {!disabled && !account.error && (
        <PracticeAccountTour creating={creating} needsSelection={!partial && !selected} sample={sampleLogin} />
      )}
      <p>{t('inspection.practice.site', { origin: practiceOrigin })}</p>
      {action}
      {!creating && !partial && (
        <Button data-practice-action="new-account" type="link" onClick={() => choose('new')}>
          {t('inspection.practice.newAccount')}
        </Button>
      )}
      {creating && options.length > 0 && (
        <Button type="link" onClick={() => choose('')}>
          {t('inspection.practice.savedAccount')}
        </Button>
      )}
    </Form>
  );
}

function AccountSelection({ account }: { account: Account }) {
  const { t } = useTranslation();
  const { partial, creating } = account;
  return (
    <>
      {partial ? (
        <strong>{partial.account.name}</strong>
      ) : creating ? (
        <PracticeSampleFields sample={sampleLogin} />
      ) : (
        <SavedAccountPicker account={account} />
      )}
      {account.error && (
        <div role="alert">
          {partial && (
            <p>
              {t(partial.binding === undefined ? 'inspection.practice.savedRetry' : 'inspection.practice.grantedRetry')}
            </p>
          )}
          {t(account.error, { defaultValue: t('credentials.errors.REQUEST_FAILED') })}
        </div>
      )}
    </>
  );
}
function SavedAccountPicker({ account }: { account: Account }) {
  const { t } = useTranslation();
  return (
    <>
      <Form.Item label={t('inspection.practice.savedAccount')}>
        <Select
          aria-label={t('inspection.practice.savedAccount')}
          aria-description={
            account.selection
              ? undefined
              : t('inspection.practice.returningHint', { action: t('inspection.practice.newAccount') })
          }
          value={account.selection || null}
          placeholder={t('inspection.practice.chooseAccount')}
          onChange={account.choose}
          options={account.options.map(item => ({ value: item.reference, label: item.name }))}
        />
      </Form.Item>
    </>
  );
}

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

import { Alert, Button, Modal } from 'antd';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { countNewServices, type RegistrationDialogView } from '../model/entity-registration-model';
import styles from './entity-registration.module.css';
import { RegistrationTable } from './entity-registration-table';

export function RegistrationDialog({ view }: { view: RegistrationDialogView }) {
  const { t } = useTranslation();
  return (
    <Modal
      open
      title={t('entityRegistration.action')}
      onCancel={view.close}
      width="min(780px, calc(100vw - 32px))"
      className={styles.dialog ?? ''}
      maskClosable={!view.applyPending}
      keyboard={!view.applyPending}
      closable={!view.applyPending}
      footer={<RegistrationFooter view={view} />}
    >
      <RegistrationNotices view={view} />
      <RegistrationSummary view={view} />
      <RegistrationTable view={view} />
    </Modal>
  );
}

function RegistrationFooter({ view }: { view: RegistrationDialogView }) {
  const { t } = useTranslation();
  const close = useRef<HTMLButtonElement>(null);
  const complete = view.review.selectionLocked && !view.review.actionable.length && !view.applyPending;
  useEffect(() => {
    if (complete) close.current?.focus();
  }, [complete]);
  const label = view.review.selectionLocked
    ? view.review.actionable.length
      ? t('entityRegistration.retry', { count: view.review.actionable.length })
      : t('entityRegistration.complete')
    : t('entityRegistration.confirm', { count: view.review.reviewed.length });
  return (
    <div className={styles.footer}>
      <Button ref={close} onClick={view.close} disabled={view.applyPending}>
        {t('common.close')}
      </Button>
      <Button
        type="primary"
        disabled={!view.review.actionable.length || view.previewFetching || view.previewError}
        loading={view.applyPending}
        onClick={view.submit}
      >
        {label}
      </Button>
    </div>
  );
}

function RegistrationNotices({ view }: { view: RegistrationDialogView }) {
  const { t } = useTranslation();
  const remaining = view.review.actionable.length;
  return (
    <>
      {(view.previewError || view.applyError) && (
        <Alert type="error" showIcon message={t('entityRegistration.failed')} />
      )}
      {view.outcomes.size > 0 && (
        <Alert
          type={remaining ? 'warning' : 'success'}
          showIcon
          message={t(remaining ? 'entityRegistration.partial' : 'entityRegistration.completed', {
            completed: view.review.completed.length,
            remaining
          })}
        />
      )}
      {view.review.conflicts.length > 0 && (
        <Alert type="warning" showIcon message={t('entityRegistration.conflictHint')} />
      )}
      {view.review.ignored.length > 0 && <p className={styles.ignoredHint}>{t('entityRegistration.ignoredHint')}</p>}
    </>
  );
}

function RegistrationSummary({ view }: { view: RegistrationDialogView }) {
  const { t } = useTranslation();
  return (
    <p className={styles.summary}>
      {t('entityRegistration.summary', {
        services: countNewServices(view.review.reviewed),
        monitors: view.review.reviewed.reduce((sum, row) => sum + row.monitors.length, 0),
        conflicts: view.review.conflicts.length
      })}
    </p>
  );
}

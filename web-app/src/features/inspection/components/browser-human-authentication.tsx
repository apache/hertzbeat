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
import { useRef, type FormEvent } from 'react';
import { Button } from 'antd';
import { useTranslation } from 'react-i18next';
import styles from './browser-workspace-drawer.module.css';
import type { BrowserWorkspaceView, WorkspaceAuthentication } from '../model/browser-workspace';

export function BrowserHumanAuthentication({ state }: { state: BrowserWorkspaceView }) {
  const { t } = useTranslation();
  const authentication = state.authentication;
  if (!authentication) return null;
  const disabled = !state.held || state.busy;
  return (
    <section className={styles.authentication} aria-label={t('inspection.browser.auth.title')}>
      <h3>{t('inspection.browser.auth.title')}</h3>
      <p>{t('inspection.browser.auth.hint')}</p>
      {authentication.fields.map(field => (
        <SecretControl key={field.id} field={field} disabled={disabled} send={state.perform} />
      ))}
      <Button disabled={disabled} onClick={() => void state.perform('take')}>
        {t('inspection.browser.auth.refresh')}
      </Button>
      <Button disabled={disabled || !authentication.canSubmit} onClick={() => void state.perform('authSubmit')}>
        {t('inspection.browser.auth.submit')}
      </Button>
      <Button disabled={disabled} onClick={() => void state.perform('resume')}>
        {t('inspection.browser.auth.resume')}
      </Button>
    </section>
  );
}

function SecretControl({
  field,
  disabled,
  send
}: {
  field: WorkspaceAuthentication['fields'][number];
  disabled: boolean;
  send: BrowserWorkspaceView['perform'];
}) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!input.current || disabled) return;
    const value = input.current.value;
    input.current.value = '';
    if (value) void send('authInput', field.id, value);
  };
  return (
    <form className={styles.secret} onSubmit={submit} autoComplete="off">
      <label>
        {t(`inspection.browser.auth.${field.kind}`)}
        <input
          ref={input}
          type={field.kind === 'account' ? 'text' : 'password'}
          autoComplete="off"
          maxLength={500}
          disabled={disabled}
        />
      </label>
      <Button htmlType="submit" disabled={disabled}>
        {t('inspection.browser.auth.send')}
      </Button>
    </form>
  );
}

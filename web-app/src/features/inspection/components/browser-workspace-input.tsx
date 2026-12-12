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
import { useRef, useState, type FormEvent, type RefObject } from 'react';
import { Button, Select } from 'antd';
import { useTranslation } from 'react-i18next';
import type { BrowserWorkspaceView } from '../model/browser-workspace';
import styles from './browser-workspace-drawer.module.css';

export function BrowserWorkspaceInput({ state, compact = false }: { state: BrowserWorkspaceView; compact?: boolean }) {
  const { t } = useTranslation();
  const controls = state.frame?.inputs ?? [];
  const [target, select] = useState(controls[0]?.target ?? '');
  const input = useRef<HTMLInputElement>(null);
  const disabled = !state.held || state.busy || !controls.some(item => item.target === target);
  if (!controls.length || state.authentication) return null;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (disabled || !input.current) return;
    const value = input.current.value;
    input.current.value = '';
    void state.perform('input', target, value);
  };
  return (
    <section
      className={compact ? styles.compactInput : styles.authentication}
      aria-label={t('inspection.browser.input.title')}
    >
      <InputHeading compact={compact} />
      <form className={styles.secret} onSubmit={submit} autoComplete="off">
        <Select
          aria-label={t('inspection.browser.input.control')}
          value={target}
          onChange={select}
          disabled={!state.held || state.busy}
          options={controls.map(item => ({ value: item.target, label: item.label }))}
        />
        <InputValue input={input} compact={compact} disabled={disabled} />
        <Button htmlType="submit" disabled={disabled}>
          {t('inspection.browser.input.send')}
        </Button>
      </form>
    </section>
  );
}

function InputHeading({ compact }: { compact: boolean }) {
  const { t } = useTranslation();
  if (compact) return null;
  return (
    <>
      <h3>{t('inspection.browser.input.title')}</h3>
      <p>{t('inspection.browser.input.hint')}</p>
    </>
  );
}

function InputValue({
  input,
  compact,
  disabled
}: {
  input: RefObject<HTMLInputElement>;
  compact: boolean;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  return (
    <label>
      {!compact && t('inspection.browser.input.value')}
      <input
        ref={input}
        aria-label={t('inspection.browser.input.value')}
        placeholder={compact ? t('inspection.browser.input.value') : undefined}
        type="text"
        maxLength={500}
        disabled={disabled}
      />
    </label>
  );
}

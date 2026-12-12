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
import { Button, Select } from 'antd';
import { useTranslation } from 'react-i18next';
import type { BrowserWorkspaceView, WorkspaceFrame } from '../model/browser-workspace';
import styles from './browser-workspace-drawer.module.css';

export function Snapshot({
  frame,
  fit,
  disabled,
  tap
}: {
  frame: WorkspaceFrame;
  fit?: boolean;
  disabled: boolean;
  tap: (target: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      className={styles.frame}
      style={{
        aspectRatio: `${frame.width} / ${frame.height}`,
        width: fit ? `min(100%, ${(100 * frame.width) / frame.height}cqh)` : undefined
      }}
    >
      <img alt={t('inspection.browser.snapshot')} src={`data:image/jpeg;base64,${frame.image}`} draggable={false} />
      {frame.buttons.map(button => (
        <button
          key={button.target}
          type="button"
          aria-label={button.target}
          disabled={disabled}
          className={styles.target}
          onClick={() => tap(button.target)}
          style={{
            left: `${(button.x / frame.width) * 100}%`,
            top: `${(button.y / frame.height) * 100}%`,
            width: `${(button.width / frame.width) * 100}%`,
            height: `${(button.height / frame.height) * 100}%`
          }}
        />
      ))}
    </div>
  );
}

export function Controls({ state, readOnly = false }: { state: BrowserWorkspaceView; readOnly?: boolean }) {
  const { t } = useTranslation();
  return (
    <div className={styles.controls}>
      <Select
        aria-label={t('inspection.browser.scope')}
        placeholder={t('inspection.browser.scope')}
        value={state.scope || null}
        options={state.scopes.map(value => ({ value, label: value }))}
        onChange={state.select}
        disabled={state.held || state.busy || Boolean(state.scopeLocked)}
      />
      {!readOnly && (
        <>
          <Button
            disabled={!state.scopes.includes(state.scope) || state.held || state.busy}
            onClick={() => void state.perform('take')}
          >
            {t('inspection.browser.take')}
          </Button>
          <Button disabled={!state.held || state.busy} onClick={() => void state.perform('release')}>
            {t('inspection.browser.release')}
          </Button>
          <Button disabled={!state.held || state.busy} onClick={() => void state.perform('frame')}>
            {t('inspection.browser.refresh')}
          </Button>
        </>
      )}
    </div>
  );
}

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

import { SettingOutlined } from '@ant-design/icons';
import { Button, Drawer, Tooltip } from 'antd';
import type { TFunction } from 'i18next';
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';

import { DEFAULT_LOG_ANALYSIS, validLogAnalysis, type LogAnalysisState } from '@/platform/perses';
import type { LogInspectorAnalysisIntent } from '../model/explore-log-inspector-analysis';
import type { LogFacetField } from '../model/explore-log-facets';
import { ExploreLogAnalysisControls } from './explore-log-analysis-controls';
import styles from './explore-log-representations.module.css';

type Props = {
  value: LogAnalysisState;
  fields: LogFacetField[];
  extraFields?: string[];
  onChange: (value: LogAnalysisState) => boolean | void;
  pending: boolean;
  invalid: boolean;
  rawDraft: string | undefined;
  focusIntent?: LogInspectorAnalysisIntent | undefined;
  onFocused?: (() => void) | undefined;
  t: TFunction;
  showTrigger?: boolean;
};

export function ExploreLogAnalysisSettings({
  value,
  fields,
  extraFields = [],
  onChange,
  pending,
  invalid,
  rawDraft,
  focusIntent,
  onFocused,
  t,
  showTrigger = true
}: Props) {
  const [open, setOpen] = useState(false);
  const [local, setLocal] = useState(value);
  const malformedDraft = rawDraft !== undefined && !validLogAnalysis(rawDraft);
  const [recovered, setRecovered] = useState(!malformedDraft);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // An inspector shortcut already ran the query. Let Enter open its field without covering the result.
    if (focusIntent && !pending) trigger.current?.focus({ preventScroll: true });
  }, [focusIntent, pending]);
  const close = () => {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  };
  return (
    <>
      <span className={styles.analysisStatus} role={pending || invalid ? 'status' : undefined}>
        {invalid ? t('explore.logAnalysis.invalid') : pending ? t('explore.logAnalysis.pending') : null}
      </span>
      {showTrigger && (
        <Tooltip title={t('explore.logAnalysis.label')}>
          <Button
            ref={trigger}
            aria-label={t('explore.logAnalysis.label')}
            icon={<SettingOutlined aria-hidden />}
            onClick={() => {
              setLocal(value);
              setRecovered(!malformedDraft);
              setOpen(true);
            }}
          />
        </Tooltip>
      )}
      {open && (
        <SettingsDrawer
          {...{ close, recovered, local, onChange, t, malformedDraft }}
          {...{ setLocal, setRecovered, fields, extraFields, focusIntent, onFocused }}
        />
      )}
    </>
  );
}

type SettingsDrawerProps = {
  close: () => void;
  recovered: boolean;
  local: LogAnalysisState;
  onChange: (value: LogAnalysisState) => boolean | void;
  t: TFunction;
  malformedDraft: boolean;
  setLocal: Dispatch<SetStateAction<LogAnalysisState>>;
  setRecovered: Dispatch<SetStateAction<boolean>>;
  fields: LogFacetField[];
  extraFields: string[];
  focusIntent: Props['focusIntent'];
  onFocused: Props['onFocused'];
};
function SettingsDrawer({
  close,
  recovered,
  local,
  onChange,
  t,
  malformedDraft,
  setLocal,
  setRecovered,
  fields,
  extraFields,
  focusIntent,
  onFocused
}: SettingsDrawerProps) {
  const [ready, setReady] = useState(false);
  return (
    <Drawer
      open
      width="min(640px, 100%)"
      afterOpenChange={setReady}
      title={t('explore.logAnalysis.label')}
      onClose={close}
      footer={<AnalysisSettingsFooter {...{ close, recovered, local, onChange, t }} />}
    >
      {malformedDraft && !recovered && (
        <p role="alert">
          {t('explore.logAnalysis.invalid')}{' '}
          <Button
            onClick={() => {
              setLocal({ ...DEFAULT_LOG_ANALYSIS });
              setRecovered(true);
            }}
          >
            {t('explore.logAnalysis.reset')}
          </Button>
        </p>
      )}
      <ExploreLogAnalysisControls
        focusIntent={ready ? focusIntent : undefined}
        onFocused={onFocused}
        value={local}
        fields={fields}
        extraFields={extraFields}
        onChange={setLocal}
        pending={false}
        invalid={false}
        t={t}
      />
    </Drawer>
  );
}

function AnalysisSettingsFooter({
  close,
  recovered,
  local,
  onChange,
  t
}: {
  close: () => void;
  recovered: boolean;
  local: LogAnalysisState;
  onChange: (value: LogAnalysisState) => boolean | void;
  t: TFunction;
}) {
  return (
    <div className={styles.footer}>
      <Button onClick={close}>{t('common.cancel')}</Button>
      <Button
        type="primary"
        disabled={!recovered || !validLogAnalysis(JSON.stringify(local))}
        onClick={() => {
          if (onChange(local) !== false) close();
        }}
      >
        {t('common.confirm')}
      </Button>
    </div>
  );
}

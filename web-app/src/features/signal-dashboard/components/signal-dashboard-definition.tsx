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

import { useState } from 'react';
import { Button, Input, Select } from 'antd';
import { useTranslation } from 'react-i18next';
import type { HertzBeatDashboardDocument } from '@/platform/perses';
import { globalTimeRanges } from '@/shared/time';
import { DashboardSelectorSetting } from './dashboard-selector-setting';
import { DashboardLayoutControls } from './dashboard-layout-controls';
import { DashboardLinksEditor } from './dashboard-links';
import { DashboardSectionsEditor } from './dashboard-sections-editor';
type Removal = { remove: ((id: string) => void) | undefined };

import type { DashboardViewProps, PanelEditorProps } from '../model/signal-dashboard-view-model';
import { DashboardActionSettings } from './dashboard-action-settings';
import { AlertEvents } from './dashboard-alert-settings';
import { SignalDashboardPanelEditor } from './signal-dashboard-panel-editor';
import { SignalDashboardVariablesEditor } from './signal-dashboard-variables-editor';
import styles from './signal-dashboard.module.css';

export function SignalDashboardDefinition({
  state,
  actions,
  panelId,
  remove
}: DashboardViewProps & Removal & { panelId: string | undefined }) {
  const { t } = useTranslation();
  const document = state.document!;
  const update = (change: (next: HertzBeatDashboardDocument) => void) => {
    const next = structuredClone(document);
    change(next);
    actions.update(next);
  };
  const disabled = state.busy;
  const editor = { remove, document, disabled, update: actions.update, scope: state.runtimeIdentity };
  return (
    <fieldset className={styles.fields} disabled={disabled}>
      <legend>{t('signalDashboard.definition')}</legend>
      <label>
        {t('signalDashboard.name')}
        <Input
          aria-label={t('signalDashboard.name')}
          value={document.spec.display.name}
          maxLength={255}
          onChange={event =>
            update(next => {
              next.spec.display.name = event.target.value;
            })
          }
        />
      </label>
      <DashboardSettings update={update} editor={editor} timeZone={state.timeZone} />
      {panelId && (
        <SelectedPanelDefinition
          key={panelId}
          {...editor}
          panelId={panelId}
          invalidText={
            state.editor?.invalidPanelJson && Object.hasOwn(state.editor.invalidPanelJson, panelId)
              ? state.editor.invalidPanelJson[panelId]
              : undefined
          }
        />
      )}
    </fieldset>
  );
}

function DashboardDefaults({
  document,
  timeZone,
  disabled,
  update
}: {
  document: HertzBeatDashboardDocument;
  timeZone: string;
  disabled: boolean;
  update: (change: (document: HertzBeatDashboardDocument) => void) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      {' '}
      <label>
        {t('signalDashboard.defaultDuration')}
        <Select
          disabled={disabled}
          value={document.spec.duration}
          options={globalTimeRanges.map(value => ({ value, label: value }))}
          onChange={duration =>
            update(next => {
              next.spec.duration = duration;
            })
          }
        />
      </label>
      <label>
        {t('signalDashboard.autoRefresh')}
        <Select
          disabled={disabled}
          value={document.spec.refreshInterval ?? '0s'}
          options={['0s', '30s', '1m'].map(value => ({ value, label: value }))}
          onChange={value =>
            update(next => {
              next.spec.refreshInterval = value;
            })
          }
        />
      </label>
      <label>
        {t('signalDashboard.timeZone')}
        <Input
          value={document.spec.timezone ?? ''}
          placeholder={timeZone}
          onChange={event =>
            update(next => {
              if (event.target.value) next.spec.timezone = event.target.value;
              else delete next.spec.timezone;
            })
          }
        />
      </label>
    </>
  );
}

function SelectedPanelDefinition(
  props: PanelEditorProps & Removal & { scope: string; invalidText: string | undefined }
) {
  const { document, panelId, update, disabled } = props;
  const { t } = useTranslation();
  return (
    <>
      <SignalDashboardPanelEditor {...props} />
      <DashboardActionSettings {...props} disabled={disabled || props.invalidText !== undefined} />
      <DashboardLinksEditor
        links={document.spec.panels[panelId]!.spec.links}
        disabled={disabled || props.invalidText !== undefined}
        change={links => {
          const next = structuredClone(document);
          next.spec.panels[panelId]!.spec.links = links;
          update(next);
        }}
      />
      <DashboardLayoutControls {...props} />
      <Button danger disabled={disabled || !props.remove} onClick={() => props.remove?.(panelId)}>
        {t('signalDashboard.removePanel')}
      </Button>
    </>
  );
}

function DashboardSettings({
  editor,
  update,
  timeZone
}: {
  editor: Omit<PanelEditorProps, 'panelId'>;
  timeZone: string;
  update: (change: (next: HertzBeatDashboardDocument) => void) => void;
}) {
  const { t } = useTranslation();
  const { document, disabled } = editor;
  const [expanded, setExpanded] = useState(false);
  return (
    <details onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary>{t('signalDashboard.settings')}</summary>
      <div className={styles.fields}>
        <label>
          {t('signalDashboard.description')}
          <Input.TextArea
            aria-label={t('signalDashboard.description')}
            value={document.spec.display.description ?? ''}
            maxLength={512}
            onChange={event =>
              update(next => {
                next.spec.display.description = event.target.value;
              })
            }
          />
        </label>
        <div>
          {t('signalDashboard.key')}: <code>{document.metadata.name}</code>
        </div>
        {expanded && <DashboardSelectorSetting document={document} disabled={disabled} update={update} />}
        <DashboardDefaults document={document} timeZone={timeZone} disabled={disabled} update={update} />
        <DashboardSectionsEditor {...editor} />
        <DashboardLinksEditor
          links={document.spec.links}
          disabled={disabled}
          change={links =>
            update(next => {
              next.spec.links = links;
            })
          }
        />
        <AlertEvents document={document} disabled={disabled} update={update} />
        <SignalDashboardVariablesEditor document={document} update={editor.update} disabled={disabled} />
      </div>
    </details>
  );
}

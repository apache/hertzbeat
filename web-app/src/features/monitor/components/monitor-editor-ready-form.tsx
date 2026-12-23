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

import { Alert, Button } from 'antd';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { OperationalFormActions, OperationalStatePanel } from '@/shared/operational-page';

import type { MonitorEditorCommandFeedback, MonitorEditorDraft } from '../model/monitor-editor-model';
import { MonitorEditorAppPicker } from './monitor-editor-app-picker';
import { monitorEditorFieldLabels } from './monitor-editor-field-labels';
import type { MonitorEditorFormController } from './monitor-editor-form-model';
import { MonitorEditorConnectionSection, MonitorEditorMetadataSection } from './monitor-editor-ready-sections';
import { MonitorEditorValidationSummary } from './monitor-editor-validation-summary';
import styles from './monitor-editor-form-view.module.css';

export function ReadyMonitorEditorForm({
  mode,
  controller,
  draft
}: {
  mode: 'new' | 'edit';
  controller: MonitorEditorFormController;
  draft: MonitorEditorDraft;
}) {
  const { t, i18n } = useTranslation();
  const [metadataVisible, setMetadataVisible] = useState(() => hasMonitorMetadata(draft));
  const [appPickerOpen, setAppPickerOpen] = useState(false);
  const labels = monitorEditorFieldLabels(t);
  const context = {
    draft,
    controller,
    validationIssues: controller.state.validationIssues,
    language: i18n.language,
    labels,
    invalidMessage: t('monitor.editor.invalidField'),
    hostPlaceholder: t('monitor.editor.hostPlaceholder')
  };
  return (
    <>
      <MonitorEditorValidationSummary
        issues={controller.state.validationIssues}
        defines={controller.state.defines}
        language={i18n.language}
      />
      <MonitorEditorConnectionSection
        mode={mode}
        controller={controller}
        draft={draft}
        context={context}
        onChangeApplication={() => setAppPickerOpen(true)}
      />
      <MonitorEditorMetadataSection
        controller={controller}
        draft={draft}
        labels={labels}
        visible={metadataVisible}
        toggle={() => setMetadataVisible(value => !value)}
      />
      <MonitorEditorCommandResult feedback={controller.state.feedback} />
      <MonitorEditorActions controller={controller} />
      <MonitorEditorApplicationPicker
        mode={mode}
        controller={controller}
        open={appPickerOpen}
        setOpen={setAppPickerOpen}
      />
    </>
  );
}

function MonitorEditorApplicationPicker({
  mode,
  controller,
  open,
  setOpen
}: {
  mode: 'new' | 'edit';
  controller: MonitorEditorFormController;
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  if (mode !== 'new') return null;
  return (
    <MonitorEditorAppPicker
      apps={controller.state.apps}
      open={open}
      onCancel={() => setOpen(false)}
      onSelect={app => {
        setOpen(false);
        controller.actions.changeSource({ app, scrape: 'static' });
      }}
    />
  );
}

/**
 * Existing ownership data stays visible while a new empty monitor keeps optional
 * metadata out of the connection task's first viewport.
 */
function hasMonitorMetadata(draft: MonitorEditorDraft) {
  return Boolean(
    Object.keys(draft.monitor.labels ?? {}).length ||
    Object.keys(draft.monitor.annotations ?? {}).length ||
    draft.monitor.description?.trim() ||
    draft.grafanaDashboard.enabled
  );
}

function MonitorEditorActions({ controller }: { controller: MonitorEditorFormController }) {
  const { t } = useTranslation();
  const { busy, command } = controller.state;
  return (
    <OperationalFormActions>
      <div className={styles.formRail}>
        <div className={styles.formActions}>
          <Button onClick={controller.actions.cancel}>{t('common.cancel')}</Button>
          <Button
            aria-label={t('monitor.editor.detect')}
            title={t('monitor.editor.detectHelp')}
            loading={command === 'detecting'}
            disabled={busy}
            onClick={() => void controller.actions.detect()}
          >
            {t('monitor.editor.detect')}
          </Button>
          <Button
            aria-label={t('common.save')}
            type="primary"
            loading={command === 'saving'}
            disabled={busy}
            onClick={() => void controller.actions.save()}
          >
            {t('common.save')}
          </Button>
        </div>
      </div>
    </OperationalFormActions>
  );
}

function MonitorEditorCommandResult({ feedback }: { feedback: MonitorEditorCommandFeedback | null }) {
  const { t } = useTranslation();
  if (!feedback) return null;
  if (typeof feedback !== 'string') {
    return (
      <div className={`${styles.formRail} ${styles.commandFeedback}`}>
        <OperationalStatePanel
          kind={commandFailureState(feedback.failure)}
          title={t(feedback.action === 'detect' ? 'monitor.editor.detectFailed' : 'monitor.editor.saveFailed')}
          description={<MonitorEditorFailureDescription feedback={feedback} />}
        />
      </div>
    );
  }
  return (
    <div className={`${styles.formRail} ${styles.commandFeedback}`}>
      <Alert
        role="status"
        showIcon
        type={commandFeedbackType(feedback)}
        message={t(feedback === 'detect-success' ? 'monitor.editor.detectSuccess' : 'monitor.editor.saveUnknown')}
      />
    </div>
  );
}

function MonitorEditorFailureDescription({
  feedback
}: {
  feedback: Extract<MonitorEditorCommandFeedback, { kind: 'failure' }>;
}) {
  const { t } = useTranslation();
  return (
    <span className={styles.failureDescription}>
      {feedback.diagnostic ? (
        <span className={styles.failureDiagnostic} data-monitor-backend-diagnostic>
          {t('monitor.editor.backendDiagnostic', { message: feedback.diagnostic })}
        </span>
      ) : null}
      <span>{t(`monitor.editor.failure.${feedback.failure}`)}</span>
    </span>
  );
}

function commandFeedbackType(feedback: MonitorEditorCommandFeedback) {
  if (feedback === 'detect-success') return 'success' as const;
  return 'warning' as const;
}

function commandFailureState(failure: Extract<MonitorEditorCommandFeedback, { kind: 'failure' }>['failure']) {
  if (failure === 'permission') return 'permission' as const;
  if (failure === 'unavailable') return 'unavailable' as const;
  return 'error' as const;
}

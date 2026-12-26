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

import { Alert, Button, Spin } from 'antd';
import { useTranslation } from 'react-i18next';

import type {
  AlertRuleEditorDetailState,
  AlertRuleEditorReadFailure,
  AlertRuleEditorSaveFailure,
  AlertRulePreviewState,
  AlertRuleSaveRecovery
} from '../model/alert-rule-editor-evidence';
import { alertRulePreviewPageSize, type AlertRuleDatasourceState } from '../model/alert-rule-model';
import { AlertRulePreviewTable } from './alert-rule-preview-table';

export function AlertRuleDetailEvidence(props: { state: AlertRuleEditorDetailState; retry: () => unknown }) {
  const { t } = useTranslation();
  if (props.state.kind === 'ready') return null;
  if (props.state.kind === 'loading') return <Spin />;
  return (
    <Alert
      type="error"
      showIcon
      message={t(detailFailureMessageKey(props.state.kind))}
      action={
        <Button size="small" onClick={() => void props.retry()}>
          {t('common.retry')}
        </Button>
      }
    />
  );
}

export function AlertRulePreviewEvidence({
  state,
  logWindow = false
}: {
  state: AlertRulePreviewState;
  logWindow?: boolean;
}) {
  const { t } = useTranslation();
  if (state.kind === 'idle') return null;
  if (state.kind === 'loading') {
    return (
      <span role="status">
        <Spin size="small" /> {t('alertRules.previewLoading')}
      </span>
    );
  }
  if (state.kind === 'input') {
    return <Alert type="error" showIcon message={t('alertRules.previewInputInvalid')} />;
  }
  if (state.kind === 'permission') {
    return <Alert type="error" showIcon message={t('common.permission.roleRequiredDescription')} />;
  }
  if (state.kind === 'invalid') {
    return <Alert type="error" showIcon message={t('alertRules.previewInvalid')} />;
  }
  if (state.kind === 'unavailable') return <Alert type="error" showIcon message={t('common.unavailable')} />;
  if (state.kind === 'error') return <Alert type="error" showIcon message={t('alertRules.previewFailed')} />;
  if (state.kind === 'empty') return <Alert type="warning" showIcon message={t('alertRules.previewEmpty')} />;
  return (
    <>
      <Alert
        type="success"
        showIcon
        message={t('alertRules.previewSuccess', { count: state.rowCount, pageSize: alertRulePreviewPageSize })}
      />
      <AlertRulePreviewTable evidence={state} logWindow={logWindow} />
    </>
  );
}

export function AlertRuleSaveEvidence({ failure }: { failure: AlertRuleEditorSaveFailure | undefined }) {
  const { t } = useTranslation();
  if (!failure) return null;
  return <Alert type="error" showIcon message={t(saveFailureMessageKey(failure))} />;
}

export function AlertRuleDatasourceEvidence(props: {
  state: AlertRuleDatasourceState;
  retry: () => unknown;
  missingProvider?: string | undefined;
}) {
  const { t } = useTranslation();
  if (props.missingProvider && props.state.kind === 'ready') {
    return (
      <Alert
        type="warning"
        showIcon
        message={t('alertRules.datasource.missingProvider', { provider: props.missingProvider })}
        action={
          <Button size="small" onClick={() => void props.retry()}>
            {t('common.retry')}
          </Button>
        }
      />
    );
  }
  if (props.state.kind === 'ready' && props.state.status.hasPromqlExecutor && props.state.status.hasSqlExecutor) {
    return null;
  }
  if (props.state.kind === 'loading') {
    return <Alert type="info" showIcon message={t('alertRules.datasource.checking')} />;
  }
  if (props.state.kind === 'ready') {
    return <Alert type="warning" showIcon message={t(datasourceMessageKey(props.state.status))} />;
  }
  return (
    <Alert
      type="error"
      showIcon
      message={t(props.state.kind === 'unavailable' ? 'common.unavailable' : 'common.routeError.description')}
      action={
        <Button size="small" onClick={() => void props.retry()}>
          {t('common.retry')}
        </Button>
      }
    />
  );
}

export function AlertRuleSaveRecoveryEvidence(props: {
  recovery: AlertRuleSaveRecovery | undefined;
  retrying: boolean;
  retry: () => unknown;
}) {
  const { t } = useTranslation();
  if (!props.recovery) return null;
  const message =
    props.recovery.failure === 'unavailable' ? t('common.unavailable') : t('common.routeError.description');
  return (
    <Alert
      type="warning"
      showIcon
      message={message}
      action={
        props.recovery.retryable ? (
          <Button size="small" disabled={props.retrying} onClick={() => void props.retry()}>
            {t('common.retry')}
          </Button>
        ) : undefined
      }
    />
  );
}

function datasourceMessageKey(status: Extract<AlertRuleDatasourceState, { kind: 'ready' }>['status']) {
  if (status.hasPromqlExecutor) return 'alertRules.datasource.promqlOnly';
  return status.hasSqlExecutor ? 'alertRules.datasource.sqlOnly' : 'alertRules.datasource.none';
}

function detailFailureMessageKey(failure: AlertRuleEditorReadFailure) {
  if (failure === 'missing') return 'common.notFound.description';
  if (failure === 'permission') return 'common.permission.roleRequiredDescription';
  if (failure === 'unavailable') return 'common.unavailable';
  return 'common.routeError.description';
}

function saveFailureMessageKey(failure: AlertRuleEditorSaveFailure) {
  if (failure === 'permission') return 'common.permission.roleRequiredDescription';
  if (failure === 'validation') return 'alertRules.validation';
  if (failure === 'unavailable') return 'common.unavailable';
  return 'alertRules.saveFailed';
}

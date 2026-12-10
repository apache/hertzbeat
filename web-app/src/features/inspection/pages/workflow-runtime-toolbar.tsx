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
import { executionState, executionRevision } from '../model/workflow-presentation';
import { Button, Select, Tag } from 'antd';
import { useTranslation } from 'react-i18next';
import type { ReactNode } from 'react';
import type { RuntimeView } from '../controller/use-runtime-view';
import { executionContexts } from '../model/execution-contexts';
export function RuntimeToolbar({
  view,
  backAction,
  openBrowser,
  openRecording,
  recordingPending
}: {
  view: RuntimeView;
  backAction: ReactNode;
  openBrowser: () => void;
  openRecording?: (() => void) | undefined;
  recordingPending: boolean;
}) {
  const { t } = useTranslation();
  const run = view.run.data!;
  const contexts = executionContexts(view.entries, run.workflowRef);
  return (
    <div className="inspection-runtime__toolbar">
      {backAction}
      <strong>{view.report.data?.name}</strong>
      <Tag>{executionState(t, run.status)}</Tag>
      <Select
        aria-label={t('inspection.execution.frozenVersion')}
        value={
          view.ui.invocationId ?? contexts.find(item => item.reference === (view.ui.reference ?? run.workflowRef))?.id
        }
        style={{ minWidth: 180 }}
        options={contexts.map(context => ({
          value: context.id,
          label:
            `${context.reference === run.workflowRef ? t('inspection.execution.frozenVersion') : context.reference} · ${executionRevision(t, context.reference)}` +
            (context.invocationId ? ` · ${t('inspection.trace.invocation', { index: context.index })}` : '')
        }))}
        onChange={value => {
          const context = contexts.find(item => item.id === value);
          if (context)
            view.update({ reference: context.reference, invocationId: context.invocationId, selected: undefined });
        }}
      />
      <Button onClick={() => view.update({ trajectory: true })}>{t('inspection.execution.trajectory')}</Button>
      <Button onClick={() => view.update({ reportOpen: true })}>{t('inspection.execution.report')}</Button>
      {view.active && <Button onClick={openBrowser}>{t('inspection.browser.title')}</Button>}
      {view.active && openRecording && (
        <Button loading={recordingPending} disabled={recordingPending} onClick={openRecording}>
          {t('inspection.recorder.open')}
        </Button>
      )}
      {recordingPending && <span role="status">{t('inspection.recorder.preparingTab')}</span>}
      {view.active && (
        <Button danger loading={view.cancelling} disabled={run.cancelRequested} onClick={() => void view.cancel()}>
          {t('inspection.workflow.cancel')}
        </Button>
      )}
      {view.report.data && <span>{t('inspection.execution.counts', view.report.data.counts)}</span>}
    </div>
  );
}

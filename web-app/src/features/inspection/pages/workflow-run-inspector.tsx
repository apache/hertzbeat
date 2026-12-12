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
import {
  entryTitle,
  executionState,
  executionStepState,
  executionDuration,
  executionError
} from '../model/workflow-presentation';
import { Alert, Button, Modal, Spin, theme } from 'antd';
import { useTranslation } from 'react-i18next';
import type { ReportEntry } from '../model/workflow-report-contract';
import { reportEntryTechnicalDetail } from '../model/workflow-report-contract';
import type { WorkflowRun, ActionReceipt } from '../model/workflow-contract';
import { receiptFiles } from '../model/workflow-contract';
import { useReadableReport } from '../controller/use-workflow-report';
import { InspectionScreenshot } from './workflow-screenshot';
import { themedReport } from '../model/workflow-report-theme';
import { ArtifactDownload } from './workflow-run-evidence';
type ReportReceipt = ActionReceipt | 'pending' | 'unavailable' | undefined;
function reportArtifacts(receipt: ReportReceipt) {
  const files = typeof receipt === 'object' ? receiptFiles(receipt) : [];
  const html = receipt === undefined ? undefined : (files.find(file => file.endsWith('.html')) ?? null);
  const json = files.find(file => file.endsWith('.json'));
  return { html, json };
}
export function WorkflowReportModal({
  run,
  receipt,
  close
}: {
  run: WorkflowRun;
  receipt: ReportReceipt;
  close: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { token } = theme.useToken();
  const { html, json } = reportArtifacts(receipt);
  const report = useReadableReport(run.id, i18n.language, run.status, html);
  const title = t(receipt === undefined ? 'inspection.execution.report' : 'inspection.execution.reportSnapshot');
  const failed = report.isError || (html === null && receipt !== 'pending');
  const exportView = () => {
    if (!report.data) return;
    const url = URL.createObjectURL(new Blob([report.data], { type: 'text/html' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `inspection-${run.id}-view.html`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <Modal
      open
      closable={{ 'aria-label': t('inspection.execution.backCanvas') }}
      width="min(1160px, 95vw)"
      title={title}
      onCancel={close}
      footer={
        <>
          <Button onClick={close}>{t('inspection.execution.backCanvas')}</Button>
          {receipt === undefined && (
            <Button disabled={!report.data} onClick={exportView}>
              {t('inspection.execution.exportHtml')}
            </Button>
          )}
          {html && <ArtifactDownload key={html} runId={run.id} file={html} />}
          {json && <ArtifactDownload key={json} runId={run.id} file={json} />}
        </>
      }
    >
      {report.isPending && !failed && <Spin />}
      {failed && <Alert type="error" message={t('inspection.execution.loadFailed')} />}
      {report.data && (
        <iframe
          title={title}
          srcDoc={themedReport(report.data, token)}
          sandbox=""
          className="inspection-runtime__report"
        />
      )}
    </Modal>
  );
}
export function InspectionStepEvidence({
  runId,
  entry,
  technical = true
}: {
  runId: string;
  entry: ReportEntry | undefined;
  technical?: boolean;
}) {
  const { t } = useTranslation();
  if (!entry) return <p>{t('inspection.execution.noEvidence')}</p>;
  return (
    <div className="inspection-runtime__evidence">
      <h3>{entryTitle(t, entry)}</h3>
      <p>
        <strong>{t('inspection.execution.result')}:</strong> {executionState(t, entry.outcome ?? entry.state)}
      </p>
      {entry.errorCode && <Alert type="error" message={executionError(t, entry.errorCode)} />}
      {entry.target && (
        <p>
          <strong>{t('inspection.targetUrl')}:</strong> {entry.target}
        </p>
      )}
      {entry.expected && (
        <p>
          {entry.expected} → {entry.observed ?? '—'}
        </p>
      )}
      <RecordedSteps steps={entry.steps} />
      {entry.text && <p>{entry.text}</p>}
      <InspectionScreenshot runId={runId} entry={entry} />
      {technical && (
        <details>
          <summary>{t('inspection.execution.technical')}</summary>
          <pre>{JSON.stringify(reportEntryTechnicalDetail(entry), null, 2)}</pre>
        </details>
      )}
    </div>
  );
}
function RecordedSteps({ steps }: { steps: ReportEntry['steps'] }) {
  const { t, i18n } = useTranslation();
  return (
    <>
      {' '}
      {steps?.map(step => (
        <section className="inspection-runtime__step" key={step.index}>
          <header>
            <strong>
              {step.index >= 0 ? `${step.index + 1}. ` : ''}
              {t(`inspection.execution.step.${step.type}`, { defaultValue: t('inspection.execution.step.unknown') })}
            </strong>
            <span>
              {executionStepState(t, step.type, step.status)} · {executionDuration(i18n.language, step.durationMs)}
            </span>
          </header>
          <p>{step.instruction}</p>
          {step.observed && (
            <p>
              {t('inspection.execution.observed')}: {step.observed}
            </p>
          )}
          {step.errorCode && <p>{executionError(t, step.errorCode)}</p>}
        </section>
      ))}
    </>
  );
}

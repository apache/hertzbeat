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
import { executionState, executionDuration, executionError } from '../model/workflow-presentation';

import { Alert, Button, Descriptions, Tag } from 'antd';
import { useTranslation } from 'react-i18next';
import {
  receiptDetail,
  receiptFiles,
  receiptTechnicalDetail,
  type ActionReceipt,
  type WorkflowRun
} from '../model/workflow-contract';
import { useWorkflowArtifact, useWorkflowDownload } from '../controller/use-workflow-artifact';
export function RunSummary({ run, active }: { run: WorkflowRun | undefined; active: boolean }) {
  const { t, i18n } = useTranslation();
  const cleanup = run?.processCleaned ? 'COMPLETE' : active ? 'PENDING' : 'UNKNOWN';
  return (
    <Descriptions size="small" column={2}>
      <Descriptions.Item label={t('inspection.runOutcome')}>
        <Tag>{run ? executionState(t, run.status) : '—'}</Tag>
      </Descriptions.Item>
      <Descriptions.Item label={t('inspection.duration')}>
        {run?.finishedAt ? executionDuration(i18n.language, run.finishedAt - run.createdAt) : '—'}
      </Descriptions.Item>
      <Descriptions.Item label={t('inspection.failure')}>
        {run?.errorCode ? executionError(t, run.errorCode) : '—'}
      </Descriptions.Item>
      <Descriptions.Item label={t('inspection.workflow.cleanup')}>{executionState(t, cleanup)}</Descriptions.Item>
    </Descriptions>
  );
}
export function NodeEvidence({ runId, receipt }: { runId: string; receipt: ActionReceipt }) {
  const value = receiptDetail(receipt);
  const technical = receiptTechnicalDetail(receipt);
  const { t } = useTranslation();
  return (
    <div>
      {['browserOpen', 'browserCheck'].includes(receipt.action) && (
        <p>
          {t('inspection.replayProfile.label')}:{' '}
          {t(
            value.replayProfile === 'authorized-site-v1'
              ? 'inspection.replayProfile.authorized'
              : value.replayProfile === 'default'
                ? 'inspection.replayProfile.default'
                : 'inspection.replayProfile.notRecorded'
          )}
        </p>
      )}
      <details>
        <summary>{t('inspection.execution.technical')}</summary>
        <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: 300, overflow: 'auto' }}>
          {JSON.stringify(technical, null, 2)}
        </pre>
      </details>
      {receiptFiles(receipt)
        .filter(file => file.endsWith('.png') || file.endsWith('.html'))
        .map(file => (
          <ArtifactImage key={file} runId={runId} file={file} />
        ))}
    </div>
  );
}
function ArtifactImage({ runId, file }: { runId: string; file: string }) {
  const { t } = useTranslation();
  const { url, html, failed } = useWorkflowArtifact(runId, file);
  if (failed) return <Alert type="warning" message={t('inspection.screenshotUnavailable')} />;
  if (html !== undefined)
    return (
      <iframe
        title={t('inspection.workflow.htmlReport')}
        srcDoc={html}
        sandbox=""
        style={{ width: '100%', height: 560, border: 0 }}
      />
    );
  return url ? (
    <img src={url} alt={t('inspection.screenshotAlt')} style={{ maxWidth: '100%', maxHeight: 560 }} />
  ) : null;
}
export function ArtifactDownload({ runId, file }: { runId: string; file: string }) {
  const { t } = useTranslation();
  const { failed, download } = useWorkflowDownload(runId, file);
  return (
    <Button size="small" danger={failed} onClick={() => void download()}>
      {t('inspection.workflow.download')} {file.split('.').at(-1)?.toUpperCase()}
    </Button>
  );
}

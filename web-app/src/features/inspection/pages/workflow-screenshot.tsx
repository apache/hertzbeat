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
import { Alert, Spin } from 'antd';
import { useTranslation } from 'react-i18next';
import { useWorkflowArtifact } from '../controller/use-workflow-artifact';
import type { ReportEntry } from '../model/workflow-report-contract';

export function InspectionScreenshot({ runId, entry }: { runId: string; entry: ReportEntry }) {
  const { t } = useTranslation();
  if (!['inspection', 'browserCheck'].includes(entry.action)) return null;
  if (entry.screenshotRef)
    return <RunScreenshot key={`${runId}/${entry.screenshotRef}`} runId={runId} file={entry.screenshotRef} />;
  const statuses: Record<string, string> = {
    SIZE_LIMIT: 'inspection.screenshotSizeLimit',
    CAPTURE_FAILED: 'inspection.screenshotCaptureFailed',
    REDACTED: 'inspection.screenshotRedacted'
  };
  return <p role="status">{t(statuses[entry.artifactStatus ?? ''] ?? 'inspection.screenshotNotRecorded')}</p>;
}

export function RunScreenshot({ runId, file }: { runId: string; file: string }) {
  const { t } = useTranslation();
  const image = useWorkflowArtifact(runId, file);
  const [decodeFailed, setDecodeFailed] = useState(false);
  if (image.failed || decodeFailed) return <Alert type="warning" message={t('inspection.screenshotUnavailable')} />;
  return image.url ? (
    <img
      className="inspection-runtime__screenshot"
      src={image.url}
      onError={() => setDecodeFailed(true)}
      alt={t('inspection.screenshotAlt')}
    />
  ) : (
    <Spin />
  );
}

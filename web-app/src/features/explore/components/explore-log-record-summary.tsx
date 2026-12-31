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

import { useTranslation } from 'react-i18next';

import { logSeverityLabel } from '@/shared/log-severity';
import { formatShortLocalTime } from '@/shared/time';
import { logSummaryEvidence } from '../model/explore-error-evidence';
import type { LogRow } from '../model/explore-signal-contract';
import { logBody, logServiceName, logTimestampMs } from '../model/explore-signal-model';
import { InspectorValue } from './explore-log-inspector-value';
import summaryStyles from './explore-log-record-summary.module.css';

export function InspectorRecordSummary({
  row,
  timeZone,
  recordSource,
  evidenceCurrent
}: {
  row: LogRow;
  timeZone?: string | undefined;
  evidenceCurrent: boolean;
  recordSource?: string | undefined;
}) {
  const { t } = useTranslation();
  const stamp = logTimestampMs(row);
  const severity = logSeverityLabel(row);
  const body = logBody(row, recordSource);
  const { httpStatus, detail, spanId } = logSummaryEvidence(row, body);
  return (
    <div className={summaryStyles.recordSummary}>
      <div>
        <strong data-severity={severity}>{severity ?? '—'}</strong>
        <span>{logServiceName(row) ?? '—'}</span>
        {httpStatus && <strong className={summaryStyles.httpFailure}>HTTP {httpStatus}</strong>}
        {stamp != null && (
          <time dateTime={new Date(stamp).toISOString()}>
            {formatShortLocalTime(stamp, { date: true, milliseconds: true, timeZone })}
          </time>
        )}
        {spanId && (
          <span>
            {t('explore.spanId')} <code>{spanId}</code>
          </span>
        )}
        {body != null && (
          <InspectorValue
            disabled={!evidenceCurrent}
            fieldKey={t('explore.message')}
            value={body}
            label={t('explore.logFieldMenu.viewMessage')}
          />
        )}
      </div>
      <section data-log-finding-text className={summaryStyles.recordMessage} aria-label={t('explore.message')}>
        {body ?? '—'}
      </section>
      {detail && <p className={summaryStyles.recordMessage}>{detail}</p>}
    </div>
  );
}

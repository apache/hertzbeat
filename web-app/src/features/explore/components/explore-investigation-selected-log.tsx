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

import { CopyOutlined } from '@ant-design/icons';
import { Button, Tag } from 'antd';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { InvestigationLogRecord } from '../model/explore-investigation-contract';
import { investigationLogRow } from '../model/explore-investigation-perses-model';
import { InspectorContent, type InspectorMode } from './explore-log-inspector-content';
import { logInspectorFields } from './explore-log-inspector-model';
import { useLogRecordCopy } from './explore-evidence-copy';
import { LogCopyStatus } from './explore-log-record-copy';
import { InspectorRecordSummary } from './explore-log-record-summary';
import { InvestigationLogPreviewNotice } from './investigation-log-preview-notice';
import styles from './explore-investigation-log.module.css';

type Props = {
  row: InvestigationLogRecord;
  timeZone: string;
  evidenceCurrent: boolean;
  onFocusTrace: (() => void) | undefined;
};

export function InvestigationSelectedLog({ row, timeZone, evidenceCurrent, onFocusTrace }: Props) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<InspectorMode>('fields');
  const displayed = useMemo(() => investigationLogRow(row), [row]);
  const fields = useMemo(() => logInspectorFields(displayed), [displayed]);
  // Field paths, JSON and clipboard must refer to the received record, including identity and resourceAttributes.
  const json = useMemo(() => JSON.stringify(row, null, 2), [row]);
  const { copy, onCopyKey, status, sequence } = useLogRecordCopy(json, evidenceCurrent);
  return (
    <aside className={styles.selectedLog} aria-label={t('exploreInvestigation.sections.selectedLog')}>
      <section className={styles.inspector} aria-label={t('explore.perses.logInspector')} onKeyDown={onCopyKey}>
        <header>
          <h3>{t('exploreInvestigation.sections.selectedLog')}</h3>
          <Tag color="blue">{t('exploreInvestigation.logs.anchor')}</Tag>
          <Button
            aria-label={t('explore.perses.copyLog')}
            icon={<CopyOutlined aria-hidden="true" />}
            disabled={!evidenceCurrent}
            onClick={() => void copy()}
          />
          {onFocusTrace && (
            <Button disabled={!evidenceCurrent} onClick={onFocusTrace}>
              {t('exploreInvestigation.actions.focusTrace')}
            </Button>
          )}
        </header>
        <LogCopyStatus status={status} sequence={sequence} />
        <InspectorRecordSummary row={displayed} timeZone={timeZone} evidenceCurrent={evidenceCurrent} />
        <InvestigationLogPreviewNotice rows={[row]} />
        <div className={styles.inspectorBody}>
          <InspectorContent
            mode={mode}
            onModeChange={setMode}
            json={json}
            recordSource={json}
            row={displayed}
            fields={fields}
            allowCalculatedField={false}
          />
        </div>
      </section>
    </aside>
  );
}

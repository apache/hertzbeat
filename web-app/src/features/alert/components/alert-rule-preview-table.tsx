/*
 * Licensed to the Apache Software Foundation (ASF) under one or more
 * contributor license agreements. See the NOTICE file distributed with
 * this work for additional information regarding copyright ownership.
 * The ASF licenses this file to You under the Apache License, Version 2.0
 * (the "License"); you may not use this file except in compliance with
 * the License. You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { Alert, Table } from 'antd';
import { useTranslation } from 'react-i18next';

import { formatShortLocalTime } from '@/shared/time';
import styles from '../shared/alert-rule-editor.module.css';
import {
  alertRulePreviewColumns,
  alertRulePreviewHasPresentationTruncation,
  alertRulePreviewPageSize,
  formatAlertRulePreviewValue,
  type AlertRulePreview,
  type AlertRulePreviewRow
} from '../model/alert-rule-model';

type PreviewTableRow = { key: string; values: AlertRulePreviewRow };

export function AlertRulePreviewTable({
  evidence,
  logWindow = false
}: {
  evidence: AlertRulePreview;
  logWindow?: boolean;
}) {
  const { t } = useTranslation();
  const rows = evidence.rows.map((values, index) => ({ key: String(index), values }));
  const columns = alertRulePreviewColumns(evidence.rows);
  return (
    <div className={styles.previewEvidence}>
      {alertRulePreviewHasPresentationTruncation(evidence) ? (
        <Alert type="warning" showIcon message={t('alertRules.previewTruncated')} />
      ) : null}
      <Table<PreviewTableRow>
        size="small"
        pagination={
          rows.length > alertRulePreviewPageSize
            ? { pageSize: alertRulePreviewPageSize, showSizeChanger: false }
            : false
        }
        dataSource={rows}
        rowKey="key"
        scroll={{ x: 'max-content' }}
        columns={columns.map(column => ({
          key: column,
          title: logWindow && windowColumns.has(column) ? t(`alertRules.windowPreview.${column}`) : column,
          render: (_value, row) =>
            logWindow
              ? formatWindowCell(t, column, row.values[column])
              : formatAlertRulePreviewValue(row.values[column])
        }))}
      />
    </div>
  );
}

const windowColumns = new Set(['start', 'end', 'state', 'value', 'matched']);

function formatWindowCell(t: (key: string) => string, column: string, value: AlertRulePreviewRow[string] | undefined) {
  if (
    (column === 'start' || column === 'end') &&
    typeof value === 'number' &&
    Number.isFinite(new Date(value).getTime())
  ) {
    return (
      <time title={String(value)} dateTime={new Date(value).toISOString()}>
        {formatShortLocalTime(value, { date: true, year: true, milliseconds: true })}
      </time>
    );
  }
  if (column === 'matched' && typeof value === 'boolean') {
    return t(value ? 'alertRules.windowPreview.yes' : 'alertRules.windowPreview.no');
  }
  if (column === 'state' && value === 'ready') return t('alertRules.windowPreview.ready');
  return formatAlertRulePreviewValue(value);
}

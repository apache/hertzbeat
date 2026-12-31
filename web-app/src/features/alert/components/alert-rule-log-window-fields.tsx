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

import { InputNumber, Select, Space, Typography } from 'antd';
import { useTranslation } from 'react-i18next';
import { formatShortLocalTime } from '@/shared/time';
import { logMonitorComparators, readLogMonitorCondition } from '@/shared/navigation/log-monitor-draft';
import type { AlertRuleDraft } from '../model/alert-rule-draft-contract';

type FieldProps = {
  draft: AlertRuleDraft;
  busy: boolean;
  update: (patch: Partial<AlertRuleDraft>) => void;
};
type Condition = NonNullable<ReturnType<typeof readLogMonitorCondition>>;

function describeScope(condition: Condition) {
  const entries =
    condition.version === 2
      ? { ...condition.input, release: condition.release, filter: condition.filter }
      : condition.input;
  return Object.entries(entries)
    .filter(([key, value]) => key !== 'searchSyntax' && value !== undefined)
    .map(([key, value]) => `${key}=${value}`)
    .join(' · ');
}

export function AlertRuleLogWindowFields({ draft, busy, update }: FieldProps) {
  const { t } = useTranslation();
  const condition = readLogMonitorCondition(draft.expr);
  if (!condition) return <span role="alert">{t('explore.logMonitor.invalid')}</span>;
  const { windowMs } = condition;
  const observation = draft.logMonitor;
  const scope = describeScope(condition);
  return (
    <Space direction="vertical" size="small">
      {condition.version === 2 ? (
        <IssueConditionFields condition={condition} busy={busy} update={update} />
      ) : (
        <Typography.Text>
          {condition.measure
            ? `${condition.measure.function}(${condition.measure.field})`
            : t('explore.logMonitor.count')}
        </Typography.Text>
      )}
      {scope && <Typography.Text>{scope}</Typography.Text>}
      <Typography.Text>{t('explore.logMonitor.rolling', { seconds: windowMs / 1000 })}</Typography.Text>
      {condition.version === 1 && observation && (
        <Typography.Text>
          {t('explore.logMonitor.observed', {
            value: observation.observed ?? t('explore.logMonitor.noValue'),
            start: formatShortLocalTime(observation.end - windowMs, { date: true, year: true, milliseconds: true }),
            end: formatShortLocalTime(observation.end, { date: true, year: true, milliseconds: true })
          })}
        </Typography.Text>
      )}
      <Space.Compact>
        <Select
          aria-label={t('explore.logMonitor.comparator')}
          disabled={busy || condition.version === 2}
          value={condition.comparator}
          options={logMonitorComparators.map(value => ({ value, label: value }))}
          onChange={comparator => update({ expr: JSON.stringify({ ...condition, comparator }) })}
        />
        <InputNumber
          aria-label={t('explore.logMonitor.threshold')}
          disabled={busy}
          {...(condition.version === 2 && { min: 0, max: 2147483647, precision: 0 })}
          value={condition.threshold}
          onChange={threshold => update({ expr: JSON.stringify({ ...condition, threshold }) })}
        />
      </Space.Compact>
    </Space>
  );
}

function IssueConditionFields({
  condition,
  busy,
  update
}: Pick<FieldProps, 'busy' | 'update'> & {
  condition: Extract<Condition, { version: 2 }>;
}) {
  const { t } = useTranslation();
  return (
    <>
      <Typography.Text>{t('explore.logIssues.monitor.perIssue')}</Typography.Text>
      <Space wrap>
        <Select
          aria-label={t('explore.logIssues.monitor.state')}
          value={condition.issueState}
          disabled={busy}
          options={(['new', 'active'] as const).map(value => ({
            value,
            label: t('explore.logIssues.monitor.' + value)
          }))}
          onChange={issueState => update({ expr: JSON.stringify({ ...condition, issueState }) })}
        />
        <Select
          aria-label={t('explore.logIssues.monitor.measure')}
          value={condition.issueMeasure}
          disabled={busy}
          options={(['occurrences', 'users', 'sessions'] as const).map(value => ({
            value,
            label: t('explore.logIssues.monitor.' + value)
          }))}
          onChange={issueMeasure => update({ expr: JSON.stringify({ ...condition, issueMeasure }) })}
        />
      </Space>
    </>
  );
}

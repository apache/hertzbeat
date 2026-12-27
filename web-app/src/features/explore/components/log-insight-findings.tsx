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

import { Button } from 'antd';
import { useId, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { ExactTimeWindow } from '@/shared/query-context';
import { errorOutliers, outlierRows } from '../model/log-error-outliers';
import { MIN_COMPARISON_LOGS, patternAnomalies } from '../model/log-pattern-anomalies';
import { groupLogPatterns } from '../model/explore-log-patterns';
import { patternDimensionLabel, patternFieldLabel } from '../model/log-pattern-fields';
import type { LogRow } from '../model/explore-signal-contract';
import { TransactionRailFrame } from './explore-log-transaction-frame';
import { PatternMembers } from './log-pattern-inspection';
import { PatternPager } from './log-pattern-controls';
import styles from './log-insight-findings.module.css';

type Detail = { title: string; evidence: string; rows: LogRow[]; tag: boolean; trigger: HTMLElement };
type Props = { rows: LogRow[]; window: ExactTimeWindow; timeZone: string | undefined };

export function LogInsightFindings({ rows, window, timeZone }: Props) {
  const { t } = useTranslation();
  const patterns = useMemo(() => patternAnomalies(rows, window), [rows, window]);
  const outliers = useMemo(() => errorOutliers(rows), [rows]);
  const [detail, setDetail] = useState<Detail>();
  const count = patterns.findings.length + outliers.findings.length;
  const complete = patterns.comparable && outliers.comparable > 0 && patterns.earlier + patterns.later === rows.length;
  const status = complete ? 'explore.logInsights.quiet' : 'explore.logInsights.limited';
  const summary = count ? t('explore.logInsights.found', { count }) : t(status);
  const close = () => {
    setDetail(undefined);
    requestAnimationFrame(() => detail?.trigger.focus());
  };

  return (
    <details className={styles.insights}>
      <summary>{summary}</summary>
      <h4>{t('explore.logInsights.patterns')}</h4>
      <p>{t('explore.logInsights.halves', { earlier: patterns.earlier, later: patterns.later, total: rows.length })}</p>
      {!patterns.findings.length && (
        <p>
          {t(patterns.comparable ? 'explore.logInsights.noIncrease' : 'explore.logInsights.sparseTime', {
            minimum: MIN_COMPARISON_LOGS
          })}
        </p>
      )}
      <FindingList
        items={patterns.findings}
        render={finding => {
          const title = finding.group.template;
          const scope = finding.group.dimensions
            .filter(value => value !== null)
            .map(patternDimensionLabel)
            .join(' · ');
          const evidence = t(finding.before ? 'explore.logInsights.rising' : 'explore.logInsights.emerging', {
            scope,
            before: finding.before,
            after: finding.rows.length
          });
          return (
            <FindingLink
              key={finding.group.key}
              title={title}
              evidence={evidence}
              open={trigger => setDetail({ title, evidence, rows: finding.rows, tag: false, trigger })}
            />
          );
        }}
      />
      <OutlierSection rows={rows} outliers={outliers} inspect={setDetail} />
      {detail && <InsightDetail detail={detail} timeZone={timeZone} close={close} />}
    </details>
  );
}

function OutlierSection({
  rows,
  outliers,
  inspect
}: {
  rows: LogRow[];
  outliers: ReturnType<typeof errorOutliers>;
  inspect: (detail: Detail) => void;
}) {
  const { t, i18n } = useTranslation();
  const percent = new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 1 });
  return (
    <>
      <h4>{t('explore.logInsights.outliers')}</h4>
      <p>
        {t('explore.logInsights.cohorts', {
          classified: outliers.classified,
          total: rows.length,
          errors: outliers.errors
        })}
      </p>
      {!outliers.findings.length && <p>{t(tagStatus(outliers), { minimum: MIN_COMPARISON_LOGS })}</p>}
      <FindingList
        items={outliers.findings}
        render={finding => {
          const title = patternFieldLabel(finding.field, t) + ' = ' + patternDimensionLabel(finding.value);
          const evidence = t('explore.logInsights.shares', {
            errors: finding.errors,
            totalErrors: outliers.errors,
            errorShare: percent.format(finding.errors / outliers.errors),
            logs: finding.logs,
            total: rows.length,
            logShare: percent.format(finding.logs / rows.length)
          });
          return (
            <FindingLink
              key={JSON.stringify([finding.field, finding.value])}
              title={title}
              evidence={evidence}
              open={trigger => inspect({ title, evidence, rows: outlierRows(rows, finding), tag: true, trigger })}
            />
          );
        }}
      />
    </>
  );
}

function FindingLink({
  title,
  evidence,
  open
}: {
  title: string;
  evidence: string;
  open: (trigger: HTMLElement) => void;
}) {
  const description = useId();
  return (
    <li>
      <Button type="link" aria-describedby={description} onClick={event => open(event.currentTarget)}>
        {title}
      </Button>
      <span id={description}>{evidence}</span>
    </li>
  );
}

function tagStatus(result: ReturnType<typeof errorOutliers>) {
  if (result.capacityExceeded) return 'explore.logInsights.tagLimit';
  return result.comparable ? 'explore.logInsights.noOutlier' : 'explore.logInsights.sparseTags';
}

function FindingList<T>({ items, render }: { items: T[]; render: (item: T) => ReactNode }) {
  const [page, setPage] = useState(0);
  const { t } = useTranslation();
  if (!items.length) return null;
  return (
    <>
      <ul>{items.slice(page * 10, page * 10 + 10).map(render)}</ul>
      <PatternPager page={page} size={10} total={items.length} onPage={setPage} t={t} />
    </>
  );
}

function InsightDetail({
  detail,
  timeZone,
  close
}: {
  detail: Detail;
  timeZone: string | undefined;
  close: () => void;
}) {
  const { t } = useTranslation();
  const main = useMemo(
    () => (detail.tag ? groupLogPatterns(detail.rows, detail.rows.length).groups[0] : undefined),
    [detail]
  );
  return (
    <TransactionRailFrame label={t('explore.logInsights.detail')} onClose={close}>
      <header>
        <h2>{detail.title}</h2>
        <Button onClick={close}>{t('common.close')}</Button>
      </header>
      <p>{detail.evidence}</p>
      {main && <p>{t('explore.logInsights.mainPattern', { message: main.template, count: main.rows.length })}</p>}
      <PatternMembers
        rows={detail.rows}
        timeZone={timeZone}
        t={t}
        hint={t('explore.logInsights.members', { count: detail.rows.length })}
      />
    </TransactionRailFrame>
  );
}
